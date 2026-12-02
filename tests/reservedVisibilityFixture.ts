import { fixture } from './rangeTestHelpers';
import type { Board } from '../src/types';

export function reservedVisibilityBoard(allowOverlap = false): Board {
  const board = fixture(),
    base = board.tasks[1];
  return {
    ...board,
    startDate: '2026-09-01',
    allowOverlap,
    tasks: [
      { ...base, id: 'before', title: '비우기 전에 끝난 업무', duration: 2, earliestStart: '2026-09-01' },
      {
        ...base,
        id: 'resumed',
        title: '중간에 비우고 이어 하는 업무',
        assigneeIds: ['a', 'b'],
        duration: 4,
        earliestStart: '2026-09-07',
        allocations: [
          { id: 'resumed-a', assigneeIds: ['a'], duration: 4, earliestStart: '2026-09-07' },
          { id: 'resumed-b', assigneeIds: ['b'], duration: 4, earliestStart: '2026-09-07' },
        ],
      },
      { ...base, id: 'after', title: '비운 뒤 시작하는 업무', duration: 2, earliestStart: '2026-09-16' },
      {
        ...base,
        id: 'different-people',
        title: '앞뒤 담당자가 다른 업무',
        assigneeIds: ['a', 'b'],
        duration: 1,
        earliestStart: '2026-09-03',
        allocations: [
          { id: 'early-a', assigneeIds: ['a'], duration: 1, earliestStart: '2026-09-03' },
          { id: 'late-b', assigneeIds: ['b'], duration: 1, earliestStart: '2026-09-16' },
        ],
      },
      board.tasks[0],
    ],
    reservedTimes: [
      { id: 'early', personId: 'a', start: '2026-09-04', end: '2026-09-04', label: '업무 시작 전' },
      { id: 'break', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '진행 중 잠시 비우기' },
      { id: 'late', personId: 'a', start: '2026-09-21', end: '2026-09-21', label: '업무 종료 후' },
      { id: 'other', personId: 'b', start: '2026-09-14', end: '2026-09-15', label: '다른 담당자' },
      { id: 'no-work', personId: 'c', start: '2026-09-09', end: '2026-09-09', label: '배정 없는 담당자' },
    ],
  };
}
