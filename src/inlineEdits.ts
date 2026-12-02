import { limits } from './boardContract';
import { applyAssignment } from './assignmentChanges';
import type { EditIntent } from './editing';
import { hasAssignment, type Board, type ScheduledTask, type Task } from './types';

// Cells edit one value in place only when that value fully describes the assignment.
// Split or per-person assignments keep using the assignment popover.
export const simpleAssignment = (task: Task) =>
  hasAssignment(task) && !task.milestone && !task.allocations && !task.participation?.length;

export const durationProblem = (text: string) => {
  const days = Number(text);
  return /^\d+$/.test(text.trim()) && days >= 1 && days <= limits.duration
    ? ''
    : `근무일 수를 1~${limits.duration}일로 입력해 주세요.`;
};

// The same transaction and intent as the assignment popover with only this value changed,
// so a conflict replays exactly like a popover save.
export function inlineAssignment(
  board: Board,
  schedule: Record<string, ScheduledTask>,
  task: Task,
  change: { duration?: number; date?: string },
): { board: Board; intent: Extract<EditIntent, { kind: 'assignment' }> } {
  const intent = {
    kind: 'assignment' as const,
    taskId: task.id,
    people: task.assigneeIds,
    duration: change.duration ?? task.duration!,
    participation: [],
    date: change.date ?? schedule[task.id]?.start ?? '',
    dateChanged: change.date !== undefined,
    position: '__keep',
  };
  return { board: applyAssignment(board, intent), intent };
}

export const updateTask = (board: Board, id: string, patch: Partial<Task>): Board => ({
  ...board,
  tasks: board.tasks.map(task => (task.id === id ? { ...task, ...patch } : task)),
});
