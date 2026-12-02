import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Commit } from './editing';
import { isWorkday, milestoneMessages, setMilestoneDate } from './milestones';
import type { Board, Task } from './types';

type Drag = { id: string; title: string; from: string; date: string; valid: boolean };

// A milestone is one fixed date. Dragging changes only that date; it never moves other work.
export function useMilestoneDrag({
  board,
  days,
  zoom,
  disabled,
  commit,
  lock,
}: {
  board: Board;
  days: string[];
  zoom: number;
  disabled: boolean;
  commit: Commit;
  lock: (busy: boolean) => void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const ref = useRef<{ drag: Drag; x: number; index: number; pointerId: number; element: HTMLElement } | null>(null);
  // The click that follows a drag must not also open the task form.
  const moved = useRef(false);
  const end = (save: boolean) => {
    const current = ref.current;
    if (!current) return;
    ref.current = null;
    if (current.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
    setDrag(null);
    lock(false);
    const { id, title, from, date, valid } = current.drag;
    if (save && valid && date !== from)
      void commit(setMilestoneDate(board, id, date), `마일스톤 날짜 변경 · ${title}`, {
        successMessage: `‘${title}’ 마일스톤을 ${date}로 옮겼어요.`,
      });
  };
  useEffect(() => {
    if (!drag) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        end(false);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const pointerDown = (event: PointerEvent<HTMLElement>, task: Task) => {
    if (disabled || event.button !== 0 || !task.milestone) return;
    const index = days.indexOf(task.earliestStart);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const value = { id: task.id, title: task.title, from: task.earliestStart, date: task.earliestStart, valid: true };
    ref.current = { drag: value, x: event.clientX, index, pointerId: event.pointerId, element: event.currentTarget };
    moved.current = false;
    lock(true);
  };
  const pointerMove = (event: PointerEvent<HTMLElement>) => {
    const current = ref.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const offset = Math.round((event.clientX - current.x) / zoom);
    if (!offset && !drag) return;
    moved.current = true;
    const date = days[Math.max(0, Math.min(days.length - 1, current.index + offset))];
    current.drag = { ...current.drag, date, valid: isWorkday(board, date) };
    setDrag(current.drag);
  };
  const pointerUp = (event: PointerEvent<HTMLElement>) => {
    if (ref.current?.pointerId === event.pointerId) end(true);
  };
  return {
    drag,
    message: drag && !drag.valid ? milestoneMessages.workdayOnly : '',
    handlers: (task: Task) => ({
      onPointerDown: (event: PointerEvent<HTMLElement>) => pointerDown(event, task),
      onPointerMove: pointerMove,
      onPointerUp: pointerUp,
      onPointerCancel: () => end(false),
    }),
    cancel: () => end(false),
    clickAllowed: (keyboard = false) => {
      const blocked = moved.current && !keyboard;
      moved.current = false;
      return !blocked;
    },
  };
}
