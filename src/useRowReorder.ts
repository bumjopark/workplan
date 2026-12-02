import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { uid, type Board } from './types';
import type { Commit } from './editing';
import { rowChange, type RowItem, type RowPlacement } from './rowOrder';
import { taskTree } from './taskHierarchy';

type Item = RowItem;
type Drag = {
  item: Item;
  target: string;
  after: boolean;
  placement?: RowPlacement;
  transferId: string;
  keyboard: boolean;
  pointerId?: number;
  originX: number;
  x: number;
  y: number;
};

export function useRowReorder({
  board,
  container,
  disabled,
  commit,
  lock,
}: {
  board: Board;
  container: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  commit: Commit;
  lock: (busy: boolean) => void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const ref = useRef<Drag | null>(null);
  const captured = useRef<HTMLButtonElement | null>(null);
  const origin = useRef<Board>(board);
  const finishRef = useRef<(cancel?: boolean) => void>(() => {});
  const set = (value: Drag | null) => {
    ref.current = value;
    // Pointer coordinates drive scrolling, but rows only rerender when the drop position changes.
    setDrag(previous =>
      previous &&
      value &&
      previous.item.id === value.item.id &&
      previous.target === value.target &&
      previous.after === value.after &&
      previous.placement === value.placement &&
      previous.keyboard === value.keyboard
        ? previous
        : value,
    );
  };
  const finish = (cancel = false) => {
    const current = ref.current;
    if (!current) return;
    // Release the original handle before React moves its category in the DOM.
    if (current.pointerId !== undefined && captured.current?.hasPointerCapture(current.pointerId))
      captured.current.releasePointerCapture(current.pointerId);
    captured.current = null;
    set(null);
    lock(false);
    if (!cancel) {
      try {
        const change = preview(current);
        if (JSON.stringify(change.board) !== JSON.stringify(origin.current))
          void commit(change.board, `${current.item.kind === 'task' ? '업무' : '카테고리'} 표시 순서 변경`, {
            intent: {
              kind: 'row-order',
              item: current.item,
              target: current.target,
              after: current.after,
              placement: current.placement,
              transferId: current.transferId,
            },
            successMessage: change.savedMessage,
          });
      } catch {
        /* Invalid positions are explained before dropping; no save is made. */
      }
    }
  };
  finishRef.current = finish;
  useEffect(() => {
    if (!drag) return;
    const targets = () => [
      ...(container.current?.querySelectorAll<HTMLElement>(
        drag.item.kind === 'category' ? '.task-group' : '.task-row',
      ) ?? []),
    ];
    const aim = (x: number, y: number) => {
      const current = ref.current,
        viewport = container.current?.getBoundingClientRect();
      if (!current || !viewport) return;
      const candidates = targets();
      if (x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom) {
        set({ ...current, target: current.item.id, placement: undefined, x, y });
        return;
      }
      let nearest: HTMLElement | undefined,
        distance = Infinity;
      for (const row of candidates) {
        const rect = row.getBoundingClientRect();
        const d = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
        if (d < distance) {
          distance = d;
          nearest = row;
        }
      }
      if (nearest) {
        // Category placement follows its heading, regardless of how many task rows it contains.
        const rect = (
          current.item.kind === 'category' ? (nearest.querySelector('.group-row') ?? nearest) : nearest
        ).getBoundingClientRect();
        set({
          ...current,
          target: (current.item.kind === 'category' ? nearest.dataset.categoryId : nearest.dataset.taskId)!,
          after: y > (rect.top + rect.bottom) / 2,
          placement:
            current.item.kind === 'task'
              ? x - current.originX >= 28
                ? 'inside'
                : x - current.originX <= -28
                  ? 'outside'
                  : undefined
              : undefined,
          x,
          y,
        });
      }
    };
    const move = (e: globalThis.PointerEvent) => {
      if (!ref.current?.keyboard && ref.current?.pointerId === e.pointerId) {
        e.preventDefault();
        aim(e.clientX, e.clientY);
      }
    };
    const up = (e: globalThis.PointerEvent) => {
      if (!ref.current?.keyboard && ref.current?.pointerId === e.pointerId) finishRef.current();
    };
    const cancel = () => finishRef.current(true);
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    };
    let frame = 0;
    const scroll = () => {
      const current = ref.current,
        el = container.current;
      if (current && !current.keyboard && el) {
        const r = el.getBoundingClientRect();
        const header = (el.querySelector('.sheet-header')?.getBoundingClientRect().height ?? 60) + 45;
        let delta = current.y < r.top + header + 28 ? -10 : current.y > r.bottom - 40 ? 10 : 0;
        if (current.item.kind === 'task') {
          const rows = targets();
          const first = rows[0]?.getBoundingClientRect(),
            last = rows.at(-1)?.getBoundingClientRect();
          // Keep fully visible rows under the pointer while the user reads the drop notice.
          if (delta > 0 && last) delta = Math.min(delta, Math.max(0, last.bottom - r.bottom));
          if (delta < 0 && first) delta = -Math.min(-delta, Math.max(0, r.top + header - first.top));
        } else if (delta) {
          const heading = targets()
            .find(row => row.dataset.categoryId === current.target)
            ?.querySelector('.group-row')
            ?.getBoundingClientRect();
          // A fully visible heading is a precise drop target. Keep it under the
          // pointer while the user reads the drop notice; moving beyond the
          // heading still scrolls to categories outside the viewport.
          if (
            heading &&
            heading.top >= r.top + header &&
            heading.bottom <= r.bottom &&
            current.y >= heading.top &&
            current.y <= heading.bottom
          )
            delta = 0;
        }
        if (delta && current.x >= r.left && current.x <= r.right) {
          const before = el.scrollTop;
          el.scrollTop += delta;
          if (el.scrollTop !== before) aim(current.x, current.y);
        }
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key);
    };
  }, [Boolean(drag), container]);
  useEffect(
    () => () => {
      if (ref.current) lock(false);
    },
    [lock],
  );
  const start = (item: Item, keyboard: boolean, x = 0, y = 0, pointerId?: number) => {
    if (disabled || ref.current) return;
    origin.current = board;
    set({ item, target: item.id, after: false, transferId: uid(), keyboard, pointerId, originX: x, x, y });
    lock(true);
  };
  const handle = (item: Item) => ({
    disabled,
    'aria-label': `${item.name} ${item.kind === 'task' ? '업무' : '카테고리'} 순서 이동`,
    'aria-pressed': drag?.item.id === item.id,
    title: '위아래로 순서 이동 · 오른쪽으로 하위에 넣기 · 왼쪽으로 빼기 · 키보드: Space, ↑↓←→, Enter · Esc 취소',
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 || disabled || ref.current) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.focus({ preventScroll: true });
      captured.current = e.currentTarget;
      e.currentTarget.setPointerCapture(e.pointerId);
      start(item, false, e.clientX, e.clientY, e.pointerId);
    },
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      if (![' ', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        finish(true);
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        if (ref.current) finish();
        else start(item, true);
        return;
      }
      if (!ref.current) start(item, true);
      const current = ref.current;
      if (!current?.keyboard) return;
      if (e.key === 'ArrowRight' && item.kind === 'task') {
        const visible = [...(container.current?.querySelectorAll<HTMLElement>('.task-row') ?? [])];
        const previous = visible[visible.findIndex(row => row.dataset.taskId === item.id) - 1]?.dataset.taskId;
        const target = current.target === item.id ? previous : current.target;
        if (target) set({ ...current, target, placement: 'inside' });
        return;
      }
      if (e.key === 'ArrowLeft' && item.kind === 'task') {
        set(
          current.placement === 'inside'
            ? { ...current, placement: undefined, after: true }
            : { ...current, target: item.id, placement: 'outside' },
        );
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return;
      let next = origin.current;
      try {
        next = preview(current).board;
      } catch {
        /* Continue navigating from the original order. */
      }
      const originalIds = new Set(origin.current.tasks.map(task => task.id));
      const visibleIds = new Set(
        [...(container.current?.querySelectorAll<HTMLElement>('.task-row') ?? [])].map(row => row.dataset.taskId),
      );
      const rows =
        item.kind === 'category'
          ? next.categories
          : taskTree(next)
              .filter(
                row => !row.ancestors.includes(item.id) && originalIds.has(row.task.id) && visibleIds.has(row.task.id),
              )
              .map(row => row.task);
      const index = rows.findIndex(r => r.id === item.id),
        target = rows[index + (e.key === 'ArrowUp' ? -1 : 1)];
      if (target) {
        set({ ...current, target: target.id, after: e.key === 'ArrowDown', placement: undefined });
        const elements = container.current?.querySelectorAll<HTMLElement>(
          item.kind === 'category' ? '.task-group' : '.task-row',
        );
        [...(elements ?? [])]
          .find(el => (item.kind === 'category' ? el.dataset.categoryId : el.dataset.taskId) === target.id)
          ?.scrollIntoView({ block: 'nearest' });
      }
    },
  });
  const marker = (kind: Item['kind'], id: string) =>
    drag?.item.kind === kind
      ? `${drag.item.id === id ? ' reorder-source' : ''}${drag.target === id && (drag.target !== drag.item.id || drag.placement) ? ` reorder-${drag.placement ?? (drag.after ? 'after' : 'before')}` : ''}`
      : '';
  function preview(value: Drag) {
    return rowChange(origin.current, value.item, value.target, value.after, value.placement, value.transferId);
  }
  let notice: { text: string; warning: boolean } | undefined;
  if (drag) {
    try {
      const message = preview(drag).message;
      if (message) notice = { text: message, warning: false };
    } catch (error) {
      notice = { text: error instanceof Error ? error.message : '이 위치로 옮길 수 없어요.', warning: true };
    }
  }
  return { drag, notice, handle, marker, cancel: () => finish(true) };
}
