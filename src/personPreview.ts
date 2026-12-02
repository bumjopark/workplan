import type { PersonChange } from './personChanges';
import type { Board, ScheduledTask } from './types';

export type BoardPreview = { board: Board; schedule: Record<string, ScheduledTask> };

// Display labels do not change dates. Preserve the calculated schedule object so
// form typing and the timeline can share one preview without recalculating it.
export function labelPersonPreview<T extends BoardPreview>(
  preview: T,
  original: Board,
  change: Pick<PersonChange, 'mode' | 'label' | 'editingId' | 'deleting'>,
): T {
  if (change.mode === 'shift' || change.deleting) return preview;
  const label = change.label.trim() || (change.mode === 'leave' ? '연차' : '여유 시간');
  if (label.length > 80) throw new Error('이름은 80자 이내로 입력해 주세요.');
  const collection = change.mode === 'leave' ? 'leaves' : 'reservedTimes';
  const previousIds = new Set((original[collection] ?? []).map(item => item.id));
  const items = (preview.board[collection] ?? []).map(item =>
    item.id === change.editingId || !previousIds.has(item.id) ? { ...item, label } : item,
  );
  return { ...preview, board: { ...preview.board, [collection]: items } };
}
