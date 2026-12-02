import type { Board, BoardState } from '../src/types';
import { calculateSchedule } from '../src/scheduling';
import { hierarchyBoard, hierarchyTask } from './hierarchyFixture';

export function workloadBoard(): Board {
  const board = hierarchyBoard();
  board.startDate = '2026-10-01';
  board.name = '인력 통합 검수';
  board.tasks = [
    hierarchyTask('summary', { title: '개발 묶음' }),
    hierarchyTask('full', {
      title: '전체 배정',
      parentId: 'summary',
      assigneeIds: ['p'],
      duration: 20,
      load: { p: 100 },
    }),
    hierarchyTask('half', {
      title: '절반 배정',
      parentId: 'summary',
      assigneeIds: ['q'],
      duration: 20,
      load: { q: 50 },
    }),
    hierarchyTask('milestone', { title: '검수일', milestone: true, duration: 0, earliestStart: '2026-10-30' }),
  ];
  return board;
}
export const workloadState = (data = workloadBoard()): BoardState => ({
  data,
  schedule: calculateSchedule(data),
  revision: 1,
  history: [],
  updatedAt: '2026-10-14T00:00:00Z',
});

export function mixedKnownWorkloadBoard(): Board {
  const board = workloadBoard();
  board.allowOverlap = true;
  board.tasks[1].load = { p: 50 };
  board.tasks.push(
    hierarchyTask('unknown', {
      title: '미정 업무',
      parentId: 'summary',
      assigneeIds: ['p'],
      duration: 1,
      earliestStart: '2026-10-01',
    }),
  );
  return board;
}
