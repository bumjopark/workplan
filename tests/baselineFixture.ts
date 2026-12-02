import { hierarchyBoard, hierarchyTask } from './hierarchyFixture';
import { workloadState } from './workloadFixture';
import type { Board } from '../src/types';

export function baselineBoard(): Board {
  const board = hierarchyBoard();
  board.name = '기준선 손 계산';
  board.people = [board.people[0]];
  board.holidays = [{ date: '2026-10-09', name: '공통 휴무' }];
  board.tasks = [
    hierarchyTask('A', {
      title: '업무 A',
      assigneeIds: ['p'],
      duration: 5,
      earliestStart: '2026-10-05',
      load: { p: 100 },
      owner: '제품 책임',
      deliverable: '검증 결과',
      acceptance: '필수 검사 통과',
      notes: '공개하면 안 되는 메모',
    }),
  ];
  return board;
}
export const baselineState = (board = baselineBoard()) => workloadState(board);

export function independentBaselineBoard(): Board {
  const board = baselineBoard();
  board.people.push({ id: 'q', name: '지수', color: '#43A58F' });
  board.tasks = [
    hierarchyTask('S'),
    hierarchyTask('A', {
      title: '독립 배정',
      parentId: 'S',
      assigneeIds: ['p', 'q'],
      duration: 2,
      allocations: [
        { id: 'ap', assigneeIds: ['p'], duration: 2, earliestStart: '2026-10-05' },
        { id: 'aq', assigneeIds: ['q'], duration: 2, earliestStart: '2026-10-13' },
      ],
    }),
  ];
  return board;
}

export function unknownBaselineBoard(): Board {
  const board = baselineBoard();
  board.holidays = [];
  board.startDate = '2026-10-01';
  board.allowOverlap = true;
  board.tasks[0] = hierarchyTask('A', {
    title: '확인된 업무',
    assigneeIds: ['p'],
    duration: 20,
    earliestStart: '2026-10-01',
    load: { p: 50 },
  });
  board.tasks.push(
    hierarchyTask('B', { title: '미정 업무', assigneeIds: ['p'], duration: 1, earliestStart: '2026-10-01' }),
  );
  return board;
}

export function largeBaselineBoard(): Board {
  const board = baselineBoard();
  board.allowOverlap = true;
  board.people = Array.from({ length: 20 }, (_, i) => ({
    id: `p${i}`,
    name: `${i}`.padEnd(40, '가'),
    color: '#5B8DEF',
  }));
  board.tasks = Array.from({ length: 250 }, (_, i) =>
    hierarchyTask(`t${i}`, {
      assigneeIds: board.people.map(p => p.id),
      duration: 1,
      earliestStart: '2026-10-05',
      deliverable: '가'.repeat(1000),
      acceptance: '나'.repeat(1000),
    }),
  );
  return board;
}
