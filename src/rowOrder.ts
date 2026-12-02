import type { Board } from './types';
import { placeTask, type HierarchyChange } from './taskHierarchy';

export type RowItem = { kind: 'task' | 'category'; id: string; categoryId?: string; name: string };
export type RowPlacement = 'inside' | 'outside';
export function rowChange(
  board: Board,
  item: RowItem,
  target: string,
  after: boolean,
  placement?: RowPlacement,
  transferId = '',
): HierarchyChange {
  if (item.id === target && !placement) return { board };
  if (item.kind === 'task') {
    const task = board.tasks.find(t => t.id === item.id),
      at = board.tasks.find(t => t.id === target);
    if (!task || !at) return { board };
    if (placement === 'outside') {
      const parent = board.tasks.find(t => t.id === at.parentId);
      if (!parent) return { board };
      return placeTask(
        board,
        task,
        { parentId: parent.parentId ?? null, categoryId: parent.categoryId, targetId: parent.id, after: true },
        transferId,
      );
    }
    return placeTask(
      board,
      task,
      {
        parentId: placement === 'inside' ? at.id : (at.parentId ?? null),
        categoryId: at.categoryId,
        targetId: placement === 'inside' ? undefined : at.id,
        after,
      },
      transferId,
    );
  }
  const rows = board.categories;
  const moving = rows.find(r => r.id === item.id);
  if (!moving || !rows.some(r => r.id === target)) return { board };
  const ordered = rows.filter(r => r.id !== item.id);
  ordered.splice(ordered.findIndex(r => r.id === target) + Number(after), 0, moving);
  if (ordered.every((r, i) => r.id === rows[i].id)) return { board };
  return { board: { ...board, categories: ordered } };
}
export function reorderRows(
  board: Board,
  item: RowItem,
  target: string,
  after: boolean,
  placement?: RowPlacement,
  transferId?: string,
): Board {
  return rowChange(board, item, target, after, placement, transferId).board;
}
