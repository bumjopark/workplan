import { demoState } from '../src/demo';
import { independentTasks } from '../src/scheduling';
import type { Board } from '../src/types';

export function auditBoard(kind = 'fresh'): Board {
  const demo = demoState().data;
  // These legacy scheduler scenarios intentionally keep the original flat fixture.
  // Hierarchy behavior is covered separately without changing their established inputs.
  // The same holds for the stage-2a milestone and example statuses.
  demo.tasks = demo.tasks
    .filter(t => t.id !== 'demo-build-summary' && !t.milestone)
    .map(({ parentId: _parentId, status: _status, ...task }) => task);
  let board: Board = {
    ...demo,
    startDate: '2026-09-14',
    holidays: [],
    tasks: demo.tasks.map(t => ({ ...t, earliestStart: '2026-09-14' })),
  };
  if (kind === 'partial') {
    board.tasks[0] = { ...board.tasks[0], duration: 3, participation: [{ personId: 'backend', startDay: 3, days: 1 }] };
    board.tasks[4] = { ...board.tasks[4], earliestStart: '2026-10-05' };
    board.holidays = [{ date: '2026-09-18', name: '공통 휴일' }];
    board.leaves = [{ id: 'leave', personId: 'frontend', start: '2026-09-22', end: '2026-09-22', label: '휴가' }];
  }
  if (kind === 'mixed') board = independentTasks(board, new Set(['demo-0', 'demo-6']));
  if (kind === 'overlap') board.allowOverlap = true;
  if (kind === 'rated') {
    board.people = board.people.map(p => ({ ...p, dailyMinutes: 360 }));
    board.tasks = board.tasks.map(t => ({ ...t, load: Object.fromEntries(t.assigneeIds.map(id => [id, 50])) }));
  }
  return board;
}
