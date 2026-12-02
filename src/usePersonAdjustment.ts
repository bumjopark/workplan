import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { calculateSchedule } from './scheduling';
import { applyPersonChange } from './personChanges';
import { labelPersonPreview, type BoardPreview } from './personPreview';
import type { Commit } from './editing';
import { changedTaskIds, daySpan } from './timelineProjection';
import { uid, type Board, type ScheduledTask } from './types';

export type PersonAdjustmentRequest = {
  personId?: string;
  personIds?: string[];
  start?: string;
  end?: string;
  tab?: 'reserve' | 'shift' | 'leave';
  editingId?: string;
  initialDraft?: AdjustmentDraft;
};
export type AdjustmentDraft = {
  personId: string;
  personIds: string[];
  reschedule: boolean;
  mode: 'reserve' | 'shift' | 'leave';
  label: string;
  start: string;
  end: string;
  phase: 'idle' | 'selecting' | 'aiming' | 'review';
  editingId: string;
  deleting: boolean;
};
type Draft = AdjustmentDraft;
type Props = {
  request?: PersonAdjustmentRequest;
  board: Board;
  schedule: Record<string, ScheduledTask>;
  days: string[];
  zoom: number;
  container: RefObject<HTMLDivElement | null>;
  saving: boolean;
  commit: Commit;
  close: (saved?: boolean) => void;
};
const empty: Draft = {
  personId: '',
  personIds: [],
  reschedule: true,
  mode: 'reserve',
  label: '',
  start: '',
  end: '',
  phase: 'idle',
  editingId: '',
  deleting: false,
};

export function usePersonAdjustment(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const [original, setOriginal] = useState<{
    board: Board;
    schedule: Record<string, ScheduledTask>;
    id: string;
  } | null>(null);
  const [draft, setDraft] = useState<Draft>(empty),
    draftRef = useRef(draft);
  const [direct, setDirect] = useState(false);
  const [directPreview, setDirectPreview] = useState<BoardPreview | null>(null);
  const gesture = useRef<{
    pointerId: number;
    x: number;
    y: number;
    first: string;
    moved: boolean;
    second: boolean;
  } | null>(null);
  const point = useRef({ x: 0, y: 0 });
  const raf = useRef(0);
  const apply = (next: Draft) => {
    draftRef.current = next;
    setDraft(next);
  };
  const clearGesture = () => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    const current = gesture.current;
    gesture.current = null;
    const element = latest.current.container.current;
    if (current && element?.hasPointerCapture(current.pointerId)) element.releasePointerCapture(current.pointerId);
  };
  const reset = () => {
    clearGesture();
    setDirectPreview(null);
    apply({ ...draftRef.current, start: '', end: '', phase: 'idle', deleting: false });
  };
  const close = () => {
    if (latest.current.saving) return;
    clearGesture();
    setDirectPreview(null);
    latest.current.close();
  };
  // Capture a stable editing base only when a new adjustment is opened.
  // Polling updates must not replace an in-progress selection.
  useEffect(() => {
    clearGesture();
    setDirect(false);
    setDirectPreview(null);
    if (!props.request) {
      setOriginal(null);
      apply(empty);
      return;
    }
    const r = props.request;
    const existing = (r.tab === 'leave' ? props.board.leaves : (props.board.reservedTimes ?? [])).find(
      item => item.id === r.editingId,
    );
    setOriginal({ board: props.board, schedule: props.schedule, id: uid() });
    if (r.initialDraft) {
      apply(r.initialDraft);
      return;
    }
    const people = r.personIds ?? [r.personId ?? props.board.people[0]?.id].filter((id): id is string => Boolean(id));
    apply({
      ...empty,
      personIds: people,
      reschedule: existing && 'reschedule' in existing ? existing.reschedule !== false : true,
      personId: r.personId ?? props.board.people[0]?.id ?? '',
      mode: r.tab ?? 'reserve',
      editingId: r.editingId ?? '',
      label: existing?.label ?? (r.tab === 'leave' ? '연차' : '여유 시간'),
      start: r.start ?? '',
      end: r.end ?? r.start ?? '',
      phase: r.start ? 'review' : 'idle',
    });
  }, [props.request]);

  const schedulePreview = useMemo(() => {
    if (!original) return null;
    try {
      if (direct) {
        if (!directPreview) return null;
        const { board, schedule } = directPreview;
        return {
          board,
          schedule,
          days: 0,
          changedIds: changedTaskIds(original.board, original.schedule, schedule),
          error: '',
        };
      }
      if (
        !draft.start ||
        !draft.end ||
        draft.phase === 'idle' ||
        (draft.mode === 'shift' && draft.start === draft.end && draft.phase === 'aiming')
      )
        return null;
      const { board, days, daysByPerson } = applyPersonChange(original.board, { ...draft, label: '', id: original.id });
      const schedule = calculateSchedule(board);
      const changedIds = changedTaskIds(original.board, original.schedule, schedule);
      return { board, schedule, days, daysByPerson, changedIds, error: '' };
    } catch (failure) {
      return {
        board: original.board,
        schedule: original.schedule,
        days: 0,
        changedIds: new Set<string>(),
        error: failure instanceof Error ? failure.message : '선택한 구간을 확인해 주세요.',
      };
    }
  }, [
    original,
    draft.personId,
    draft.personIds,
    draft.reschedule,
    draft.mode,
    draft.start,
    draft.end,
    draft.editingId,
    draft.deleting,
    draft.phase === 'idle',
    draft.phase === 'aiming',
    direct,
    directPreview,
  ]);

  // Labels change only display data; keep date calculations out of typing.
  const preview = useMemo(() => {
    if (!schedulePreview || schedulePreview.error || direct || !original || draft.mode === 'shift' || draft.deleting)
      return schedulePreview;
    try {
      return labelPersonPreview(schedulePreview, original.board, draft);
    } catch (failure) {
      return { ...schedulePreview, error: failure instanceof Error ? failure.message : '이름을 확인해 주세요.' };
    }
  }, [schedulePreview, direct, original, draft.mode, draft.deleting, draft.editingId, draft.label]);

  const dateAt = (x: number, y: number) => {
    const p = latest.current,
      element = p.container.current;
    if (!element) return null;
    const rect = element.getBoundingClientRect(),
      header = element.querySelector('.date-header')?.getBoundingClientRect();
    const fixed = element.querySelector('.sticky-info')?.getBoundingClientRect().width ?? 0;
    if (!header || x < rect.left + fixed || x >= rect.right || y < header.top || y >= rect.bottom) return null;
    const index = Math.floor((x - header.left) / p.zoom);
    return p.days[index] ?? null;
  };
  const choose = (date: string) => {
    if (
      !latest.current.request ||
      latest.current.saving ||
      !(draftRef.current.mode === 'leave' ? draftRef.current.personId : draftRef.current.personIds.length)
    )
      return;
    const d = draftRef.current;
    if (d.mode !== 'shift') apply({ ...d, start: date, end: date, phase: 'review', deleting: false });
    else if (d.phase === 'aiming') apply({ ...d, end: date, phase: 'review' });
    else apply({ ...d, start: date, end: date, phase: 'aiming', deleting: false });
  };
  const update = () => {
    const date = dateAt(point.current.x, point.current.y),
      g = gesture.current,
      d = draftRef.current;
    if (!date) return;
    if (d.mode !== 'shift' && g) {
      const start = date < g.first ? date : g.first,
        end = date > g.first ? date : g.first;
      if (start !== d.start || end !== d.end) apply({ ...d, start, end, phase: 'selecting' });
    } else if (d.mode === 'shift' && d.phase === 'aiming' && date !== d.end) apply({ ...d, end: date });
  };
  const autoScroll = () => {
    raf.current = 0;
    const element = latest.current.container.current;
    if (
      !element ||
      !latest.current.request ||
      latest.current.saving ||
      (!gesture.current && draftRef.current.phase !== 'aiming')
    )
      return;
    const rect = element.getBoundingClientRect(),
      fixed = element.querySelector('.sticky-info')?.getBoundingClientRect().width ?? 0;
    if (point.current.y < rect.top || point.current.y >= rect.bottom) return;
    let amount = 0;
    if (point.current.x >= rect.right - 30 && point.current.x < rect.right)
      amount = Math.min(16, (point.current.x - rect.right + 30) / 2);
    else if (point.current.x >= rect.left + fixed && point.current.x < rect.left + fixed + 30)
      amount = -Math.min(16, (rect.left + fixed + 30 - point.current.x) / 2);
    if (amount) {
      element.scrollLeft += amount;
      update();
      raf.current = requestAnimationFrame(autoScroll);
    }
  };
  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      !latest.current.request ||
      latest.current.saving ||
      !(draftRef.current.mode === 'leave' ? draftRef.current.personId : draftRef.current.personIds.length) ||
      event.button !== 0 ||
      !event.isPrimary
    )
      return;
    const date = dateAt(event.clientX, event.clientY);
    if (!date) return;
    event.preventDefault();
    event.stopPropagation();
    setDirect(false);
    setDirectPreview(null);
    clearGesture();
    const d = draftRef.current,
      second = d.mode === 'shift' && d.phase === 'aiming';
    point.current = { x: event.clientX, y: event.clientY };
    gesture.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      first: date,
      moved: false,
      second,
    };
    if (d.mode !== 'shift') apply({ ...d, start: date, end: date, phase: 'selecting', deleting: false });
    else apply({ ...d, start: second ? d.start : date, end: date, phase: 'aiming', deleting: false });
    latest.current.container.current?.setPointerCapture(event.pointerId);
  };
  const actions = useRef({ update, autoScroll, close, reset, clearGesture, dateAt });
  actions.current = { update, autoScroll, close, reset, clearGesture, dateAt };
  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!latest.current.request || latest.current.saving) return;
      const g = gesture.current;
      if (g && event.pointerId !== g.pointerId) return;
      point.current = { x: event.clientX, y: event.clientY };
      if (g && Math.hypot(event.clientX - g.x, event.clientY - g.y) > 5) g.moved = true;
      if (g || draftRef.current.phase === 'aiming') {
        if (g) event.preventDefault();
        actions.current.update();
        if (!raf.current) raf.current = requestAnimationFrame(() => actions.current.autoScroll());
      }
    };
    const up = (event: PointerEvent) => {
      const g = gesture.current;
      if (!g || event.pointerId !== g.pointerId) return;
      point.current = { x: event.clientX, y: event.clientY };
      actions.current.update();
      const valid = actions.current.dateAt(event.clientX, event.clientY);
      actions.current.clearGesture();
      if (!valid) {
        actions.current.reset();
        return;
      }
      const d = draftRef.current;
      apply({ ...d, phase: d.mode !== 'shift' || g.moved || g.second ? 'review' : 'aiming' });
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && latest.current.request) {
        event.preventDefault();
        actions.current.close();
      }
    };
    const cancel = () => {
      if (gesture.current) actions.current.reset();
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key);
      cancelAnimationFrame(raf.current);
    };
  }, []);

  const confirm = async () => {
    if (!preview || preview.error || draft.phase !== 'review' || latest.current.saving) return;
    const selected = draft.mode === 'leave' ? [draft.personId] : draft.personIds;
    const name = original!.board.people
      .filter(p => selected.includes(p.id))
      .map(p => p.name)
      .join(', ');
    const noun = draft.mode === 'leave' ? '휴가' : '비워 두기';
    const description =
      draft.mode !== 'shift'
        ? `${noun} ${draft.deleting ? '해제' : draft.editingId ? '수정' : '등록'} · ${name} · ${draft.start}~${draft.end}`
        : `전체 일정 미루기 · ${name} · ${draft.start} → ${draft.end}`;
    if (
      await latest.current.commit(preview.board, description, {
        intent: { kind: 'person', change: { ...draft, id: original!.id } },
      })
    )
      latest.current.close(true);
  };
  const selectExisting = (id: string) => {
    clearGesture();
    const r = (draftRef.current.mode === 'leave' ? original?.board.leaves : original?.board.reservedTimes)?.find(
      x => x.id === id,
    );
    apply(
      r
        ? {
            ...draftRef.current,
            mode: draftRef.current.mode,
            label: r.label,
            personId: r.personId,
            personIds: [r.personId],
            reschedule: 'reschedule' in r ? r.reschedule !== false : true,
            start: r.start,
            end: r.end,
            editingId: r.id,
            phase: 'review',
            deleting: false,
          }
        : { ...draftRef.current, editingId: '', start: '', end: '', phase: 'idle', deleting: false },
    );
  };
  return {
    active: Boolean(props.request),
    original,
    draft,
    preview,
    direct,
    setDirect,
    directPreview: setDirectPreview,
    pointerDown,
    choose,
    reset,
    close,
    confirm,
    changePerson: (personId: string) => {
      clearGesture();
      apply({
        ...empty,
        personId,
        personIds: [personId],
        mode: draftRef.current.mode,
        label: draftRef.current.mode === 'leave' ? '연차' : '여유 시간',
      });
    },
    changePeople: (personIds: string[]) => {
      clearGesture();
      const d = draftRef.current;
      apply({
        ...d,
        personId: personIds[0] ?? '',
        personIds,
        editingId: '',
        deleting: false,
        ...(d.editingId ? { start: '', end: '', phase: 'idle' as const } : {}),
      });
    },
    changeReschedule: (reschedule: boolean) => apply({ ...draftRef.current, reschedule }),
    changeMode: (mode: Draft['mode']) => {
      clearGesture();
      apply({
        ...empty,
        mode,
        label: mode === 'leave' ? '연차' : '여유 시간',
        personId: draftRef.current.personId,
        personIds: draftRef.current.personIds,
      });
    },
    changeLabel: (label: string) => apply({ ...draftRef.current, label }),
    selectExisting,
    removeExisting: () => apply({ ...draftRef.current, deleting: true, phase: 'review' }),
    // Shifting measures the distance between dates; leave/reserve selects whole days.
    selection:
      draft.start && draft.end
        ? daySpan(
            props.days,
            draft.start < draft.end ? draft.start : draft.end,
            draft.start > draft.end ? draft.start : draft.end,
            draft.mode !== 'shift',
          )
        : null,
  };
}
export type PersonAdjustment = ReturnType<typeof usePersonAdjustment>;
