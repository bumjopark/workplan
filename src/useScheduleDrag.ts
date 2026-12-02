import { limits } from './boardContract';
import type { Commit } from './editing';
import { changedTaskIds } from './timelineProjection';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  calculateSchedule,
  createMovePlan,
  resizeScope,
  scopeSchedule,
  scopeTask,
  shiftWeekdays,
  unassignScope,
  unavailableReason,
} from './scheduling';
import type { DayAnchor } from './DayPopover';
import { hasAssignment, personNames, type Board, type ScheduledTask, type Task } from './types';

type Schedule = Record<string, ScheduledTask>;
type DragPreview = {
  board: Board;
  schedule: Schedule;
  date: string;
  error: string;
  changed: number;
  changedIds: Set<string>;
};
type Props = {
  board: Board;
  schedule: Schedule;
  zoom: number;
  container: React.RefObject<HTMLDivElement | null>;
  saving: boolean;
  commit: Commit;
  lock: (busy: boolean) => void;
};
type Gesture = {
  task: Task;
  personIds: string[];
  original: Board;
  originalSchedule: Schedule;
  plan?: ReturnType<typeof createMovePlan>;
  startDate: string;
  x: number;
  y: number;
  scroll: number;
  pointerId: number;
  active: boolean;
  delta: number;
  anchor: DayAnchor;
};

export function useScheduleDrag(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const [actionError, setActionError] = useState('');
  const [quick, setQuick] = useState<{ id: string; personIds: string[]; anchor: DayAnchor } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const armedRef = useRef<string | null>(null);
  const [armedPeople, setArmedPeople] = useState<string[]>([]);
  const armedPeopleRef = useRef<string[]>([]);
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const previewRef = useRef<DragPreview | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const raf = useRef(0);
  const point = useRef({ x: 0, y: 0 });
  const finishing = useRef(false);

  const clear = () => {
    cancelAnimationFrame(raf.current);
    const current = gesture.current;
    const element = latest.current.container.current;
    if (current && element?.hasPointerCapture(current.pointerId)) element.releasePointerCapture(current.pointerId);
    gesture.current = null;
    previewRef.current = null;
    armedRef.current = null;
    setActionError('');
    setPreview(null);
    setArmed(null);
    setArmedPeople([]);
    armedPeopleRef.current = [];
    setQuick(null);
  };
  const cancel = () => {
    if (finishing.current) return;
    clear();
    latest.current.lock(false);
  };
  const openQuick = (task: Task, anchor: DayAnchor, personIds = task.assigneeIds) => {
    if (finishing.current || latest.current.saving || armedRef.current) return;
    setActionError('');
    latest.current.lock(true);
    setQuick({ id: task.id, anchor, personIds });
  };
  const renderPreview = (delta: number) => {
    const current = gesture.current;
    if (!current) return;
    const date = shiftWeekdays(current.startDate, delta);
    let error = unavailableReason(current.original, scopeTask(current.task, current.personIds), date);
    let board = current.original;
    let schedule = current.originalSchedule;
    if (!error && delta !== 0) {
      try {
        current.plan ??= createMovePlan(current.original, current.task.id, current.personIds);
        board = current.plan(date);
        schedule = calculateSchedule(board);
      } catch (failure) {
        error = failure instanceof Error ? failure.message : '이 위치에는 일정을 배치할 수 없어요.';
      }
    }
    const changedIds = changedTaskIds(current.original, current.originalSchedule, schedule);
    const changed = changedIds.size - Number(changedIds.has(current.task.id));
    const next = { board, schedule, date, error, changed, changedIds };
    previewRef.current = next;
    setPreview(next);
    current.delta = delta;
  };
  const update = () => {
    const current = gesture.current;
    const element = latest.current.container.current;
    if (!current?.active || !element) return;
    const delta = Math.round((point.current.x - current.x + element.scrollLeft - current.scroll) / latest.current.zoom);
    if (delta !== current.delta || !previewRef.current) renderPreview(delta);
  };
  const autoScroll = () => {
    const element = latest.current.container.current;
    if (!gesture.current?.active || !element) return;
    const rect = element.getBoundingClientRect();
    const fixed = element.querySelector('.sticky-info')?.getBoundingClientRect().width ?? 520;
    const left = rect.left + fixed;
    if (point.current.x > rect.right - 35) element.scrollLeft += Math.min(18, (point.current.x - rect.right + 35) / 2);
    else if (point.current.x < left + 35) element.scrollLeft -= Math.min(18, (left + 35 - point.current.x) / 2);
    update();
    raf.current = requestAnimationFrame(autoScroll);
  };
  const finish = async (allowed: boolean) => {
    if (finishing.current) return;
    const candidate = previewRef.current;
    const current = gesture.current;
    cancelAnimationFrame(raf.current);
    if (!allowed || !candidate || candidate.error || !current || current.delta === 0) {
      cancel();
      return;
    }
    finishing.current = true;
    try {
      await latest.current.commit(
        candidate.board,
        `일정 이동 · ${personNames(current.original, current.personIds)} · ${candidate.date} · ${current.task.title}`,
        { intent: { kind: 'move', taskId: current.task.id, people: current.personIds, date: candidate.date } },
      );
    } finally {
      finishing.current = false;
      clear();
      latest.current.lock(false);
    }
  };
  const pointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    task: Task,
    anchor: DayAnchor,
    personIds = task.assigneeIds,
  ) => {
    if (
      event.button !== 0 ||
      latest.current.saving ||
      finishing.current ||
      (armedRef.current && (armedRef.current !== task.id || personIds.join() !== armedPeopleRef.current.join()))
    )
      return;
    const element = latest.current.container.current;
    if (!element) return;
    latest.current.lock(true);
    const active = armedRef.current === task.id;
    gesture.current = {
      task,
      personIds,
      original: latest.current.board,
      originalSchedule: latest.current.schedule,
      startDate: scopeSchedule(task, latest.current.schedule[task.id], personIds).start,
      x: event.clientX,
      y: event.clientY,
      scroll: element.scrollLeft,
      pointerId: event.pointerId,
      active,
      delta: 0,
      anchor,
    };
    point.current = { x: event.clientX, y: event.clientY };
    if (active) {
      element.setPointerCapture(event.pointerId);
      renderPreview(0);
      raf.current = requestAnimationFrame(autoScroll);
    }
  };

  // Window listeners keep the gesture alive while the bar's segments are rerendered.
  const actions = useRef({ update, autoScroll, finish, cancel, openQuick });
  actions.current = { update, autoScroll, finish, cancel, openQuick };
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const current = gesture.current;
      if (!current || finishing.current || event.pointerId !== current.pointerId) return;
      point.current = { x: event.clientX, y: event.clientY };
      if (!current.active && Math.hypot(event.clientX - current.x, event.clientY - current.y) > 5) {
        current.active = true;
        setQuick(null);
        armedRef.current = current.task.id;
        setArmed(current.task.id);
        armedPeopleRef.current = current.personIds;
        setArmedPeople(current.personIds);
        latest.current.container.current?.setPointerCapture(event.pointerId);
        raf.current = requestAnimationFrame(() => actions.current.autoScroll());
      }
      if (current.active) {
        event.preventDefault();
        actions.current.update();
      }
    };
    const up = (event: PointerEvent) => {
      const current = gesture.current;
      if (!current || event.pointerId !== current.pointerId || finishing.current) return;
      if (!current.active) {
        gesture.current = null;
        actions.current.openQuick(current.task, current.anchor, current.personIds);
        return;
      }
      point.current = { x: event.clientX, y: event.clientY };
      actions.current.update();
      const element = latest.current.container.current!;
      const rect = element.getBoundingClientRect();
      const info = element.querySelector('.sticky-info')!.getBoundingClientRect().width;
      const vacation = element.querySelector('.vacation-row')?.getBoundingClientRect();
      const allowed =
        event.clientX >= rect.left + info &&
        event.clientX < rect.right &&
        event.clientY > (vacation?.bottom ?? rect.top + 60) &&
        event.clientY < rect.bottom;
      void actions.current.finish(allowed);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (gesture.current || armedRef.current)) {
        event.preventDefault();
        actions.current.cancel();
      }
    };
    const cancel = () => actions.current.cancel();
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
      latest.current.lock(false);
    };
  }, []);

  return {
    quick,
    armed,
    armedPeople,
    preview,
    pointerDown,
    openQuick,
    cancel,
    actionError,
    closeQuick: () => {
      if (!latest.current.saving) {
        setQuick(null);
        latest.current.lock(false);
      }
    },
    arm: () => {
      if (quick) {
        armedRef.current = quick.id;
        setArmed(quick.id);
        armedPeopleRef.current = quick.personIds;
        setArmedPeople(quick.personIds);
        setQuick(null);
        latest.current.lock(true);
      }
    },
    unassign: async () => {
      if (!quick || latest.current.saving) return;
      const current = latest.current.board;
      const task = current.tasks.find(t => t.id === quick.id)!;
      try {
        setActionError('');
        await latest.current.commit(
          unassignScope(current, task.id, quick.personIds),
          `배정 해제 · ${personNames(current, quick.personIds)} · ${task.title}`,
          { intent: { kind: 'unassign', taskId: task.id, people: quick.personIds } },
        );
        setQuick(null);
        latest.current.lock(false);
      } catch (failure) {
        setActionError(failure instanceof Error ? failure.message : '배정을 해제할 수 없어요.');
      }
    },
    changeDuration: async (offset: number) => {
      if (!quick || latest.current.saving) return;
      const current = latest.current.board;
      const task = current.tasks.find(t => t.id === quick.id)!;
      if (!hasAssignment(task)) return;
      const oldDays = scopeTask(task, quick.personIds).duration!;
      const duration = Math.min(limits.duration, Math.max(1, oldDays + offset));
      if (duration === oldDays) return;
      try {
        setActionError('');
        const ok = await latest.current.commit(
          resizeScope(current, task.id, quick.personIds, offset),
          `기간 ${offset > 0 ? '늘리기' : '줄이기'} · ${personNames(current, quick.personIds)} · ${oldDays}→${duration}일 · ${task.title}`,
          { intent: { kind: 'resize', taskId: task.id, people: quick.personIds, offset } },
        );
        if (!ok) {
          setQuick(null);
          latest.current.lock(false);
        }
      } catch (failure) {
        setActionError(failure instanceof Error ? failure.message : '기간을 변경할 수 없어요.');
      }
    },
  };
}
