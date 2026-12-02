import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { DayAnchor } from './DayPopover';
import type { Board, Task } from './types';

export type RangeSelection = { taskId: string; start: string; end: string; personId?: string };
type Props = {
  board: Board;
  days: string[];
  zoom: number;
  container: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  lock: (busy: boolean) => void;
  select: (task: Task, selection: RangeSelection, anchor: DayAnchor) => void;
};
type Gesture = {
  task: Task;
  personId?: string;
  track: HTMLElement;
  pointerId: number;
  touch: boolean;
  x: number;
  y: number;
  first: number;
  last: number;
  moved: boolean;
};

export function useRangeSelection(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const gesture = useRef<Gesture | null>(null);
  const point = useRef({ x: 0, y: 0 });
  const raf = useRef(0);
  const [selection, setSelection] = useState<RangeSelection | null>(null);
  const indexAt = (track: HTMLElement, x: number) =>
    Math.max(
      0,
      Math.min(
        latest.current.days.length - 1,
        Math.floor((x - track.getBoundingClientRect().left) / latest.current.zoom),
      ),
    );
  const clear = () => {
    cancelAnimationFrame(raf.current);
    const current = gesture.current;
    gesture.current = null;
    if (current?.track.hasPointerCapture(current.pointerId)) current.track.releasePointerCapture(current.pointerId);
    setSelection(null);
  };
  const cancel = () => {
    if (!gesture.current) return;
    clear();
    latest.current.lock(false);
  };
  const snapshot = (current: Gesture): RangeSelection => ({
    taskId: current.task.id,
    personId: current.personId,
    start: latest.current.days[Math.min(current.first, current.last)],
    end: latest.current.days[Math.max(current.first, current.last)],
  });
  const update = () => {
    const current = gesture.current;
    if (!current) return;
    const last = indexAt(current.track, point.current.x);
    if (last !== current.last) {
      current.last = last;
      setSelection(snapshot(current));
    }
  };
  const autoScroll = () => {
    const current = gesture.current,
      element = latest.current.container.current;
    if (!current || !element) return;
    const rect = element.getBoundingClientRect(),
      fixed = element.querySelector('.sticky-info')!.getBoundingClientRect().width;
    if (point.current.x > rect.right - 30) element.scrollLeft += Math.min(16, (point.current.x - rect.right + 30) / 2);
    else if (point.current.x < rect.left + fixed + 30)
      element.scrollLeft -= Math.min(16, (rect.left + fixed + 30 - point.current.x) / 2);
    update();
    raf.current = requestAnimationFrame(autoScroll);
  };
  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>, task: Task, personId?: string) => {
    if (
      event.button !== 0 ||
      !event.isPrimary ||
      latest.current.disabled ||
      gesture.current ||
      (event.target as HTMLElement).closest('.task-bar')
    )
      return;
    const track = event.currentTarget,
      first = indexAt(track, event.clientX);
    if (latest.current.board.holidays.some(h => h.date === latest.current.days[first])) return;
    latest.current.lock(true);
    gesture.current = {
      task,
      personId,
      track,
      pointerId: event.pointerId,
      touch: event.pointerType === 'touch',
      x: event.clientX,
      y: event.clientY,
      first,
      last: first,
      moved: false,
    };
    point.current = { x: event.clientX, y: event.clientY };
    setSelection(snapshot(gesture.current));
  };
  const actions = useRef({ cancel, update, autoScroll, clear, snapshot });
  actions.current = { cancel, update, autoScroll, clear, snapshot };
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const current = gesture.current;
      if (!current || event.pointerId !== current.pointerId) return;
      point.current = { x: event.clientX, y: event.clientY };
      const dx = Math.abs(event.clientX - current.x),
        dy = Math.abs(event.clientY - current.y);
      if (!current.moved && Math.max(dx, dy) > 5) {
        if (current.touch && dy > dx) {
          actions.current.cancel();
          return;
        }
        current.moved = true;
        current.track.setPointerCapture(event.pointerId);
        raf.current = requestAnimationFrame(() => actions.current.autoScroll());
      }
      if (current.moved) {
        event.preventDefault();
        actions.current.update();
      }
    };
    const up = (event: PointerEvent) => {
      const current = gesture.current;
      if (!current || event.pointerId !== current.pointerId) return;
      point.current = { x: event.clientX, y: event.clientY };
      actions.current.update();
      const row = current.track.getBoundingClientRect(),
        rect = latest.current.container.current!.getBoundingClientRect();
      const fixed = latest.current.container.current!.querySelector('.sticky-info')!.getBoundingClientRect().width;
      const allowed =
        event.clientY >= row.top &&
        event.clientY < row.bottom &&
        event.clientX >= rect.left + fixed &&
        event.clientX < rect.right;
      const selected = actions.current.snapshot(current);
      actions.current.clear();
      latest.current.lock(false);
      if (allowed) latest.current.select(current.task, selected, { x: event.clientX, y: row.bottom, top: row.top });
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && gesture.current) {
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
      if (gesture.current) latest.current.lock(false);
    };
  }, []);
  return { selection, pointerDown, cancel };
}
