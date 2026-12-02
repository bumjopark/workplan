import { test, expect } from '@playwright/test';
import { auditBoard } from './coreAuditFixtures';
import { calculateSchedule, createMovePlan, independentTask, shiftWeekdays } from '../src/scheduling';
import { personTaskDates, type Board } from '../src/types';
import { assertOthersUnchanged, assertSchedule } from './scheduleInvariants';

for (const [id, person, successor, start, tail] of [
  ['demo-3', 'frontend', 'demo-4', '2026-09-16', ['2026-09-23', '2026-09-24', '2026-09-25', '2026-09-28']],
  ['demo-4', 'backend', 'demo-5', '2026-09-22', ['2026-09-30', '2026-10-01']],
] as const)
  test(`오른쪽 한 칸: ${person} 바로 뒤 업무가 빈 하루를 채우고 이후 일정은 유지`, () => {
    const before = auditBoard(),
      initial = calculateSchedule(before);
    const moved = createMovePlan(before, id, [person])(shiftWeekdays(start, 1)),
      result = calculateSchedule(moved);
    const dates = (taskId: string) =>
      personTaskDates(
        moved.tasks.find(t => t.id === taskId)!,
        result[taskId],
        person,
      );
    expect(dates(id)[0]).toBe(shiftWeekdays(start, 1));
    expect(dates(successor)).toEqual([start, ...tail]);
    for (const task of before.tasks)
      if (task.id !== id && task.id !== successor) {
        expect(dates(task.id), task.title).toEqual(personTaskDates(task, initial[task.id], person));
      }
    assertOthersUnchanged(before, moved, [person]);
    assertSchedule(moved);
  });

// Explicit date expectations, not a comparison with the move implementation.
// Preserve an intentional gap before the task and all non-working dates while
// filling only the same person's vacated capacity with the next work in order.
for (const shape of ['legacy', 'independent', 'partial'])
  for (const calendar of ['plain', 'holiday', 'leave', 'reserved']) {
    for (const gap of [0, 5])
      for (const cells of [1, 2])
        test(`빈자리 채우기 ${shape}/${calendar}/앞 공백 ${gap}/오른쪽 ${cells}일`, () => {
          const start = shiftWeekdays('2026-09-07', gap);
          let board: Board = {
            name: '오른쪽 이동',
            startDate: '2026-09-07',
            isExample: false,
            people: [
              { id: 'a', name: 'A', color: '#123456' },
              { id: 'b', name: 'B', color: '#654321' },
            ],
            categories: [{ id: 'c', name: '작업' }],
            tasks: ['moving', 'next', 'last'].map((id, i) => ({
              id,
              title: id,
              code: '',
              notes: '',
              type: '기타',
              categoryId: 'c',
              assigneeIds: ['a', 'b'],
              duration: i === 2 ? 2 : 4,
              earliestStart: i === 0 ? start : '',
            })),
            holidays: [],
            leaves: [],
          };
          const closed = shiftWeekdays(start, 1);
          if (calendar === 'holiday') board.holidays = [{ date: closed, name: '휴무' }];
          if (calendar === 'leave')
            board.leaves = [{ id: 'leave', personId: 'a', start: closed, end: closed, label: '휴가' }];
          if (calendar === 'reserved')
            board.reservedTimes = [{ id: 'reserve', personId: 'a', start: closed, end: closed, label: '비움' }];
          if (shape === 'partial') board.tasks[1].participation = [{ personId: 'b', startDay: 2, days: 2 }];
          if (shape === 'independent') board = independentTask(board, 'next');
          const initial = calculateSchedule(board);
          const dates = (data: Board, id: string) =>
            personTaskDates(
              data.tasks.find(t => t.id === id)!,
              calculateSchedule(data)[id],
              'a',
            );
          const oldMoving = dates(board, 'moving'),
            oldNext = dates(board, 'next');
          const moved = createMovePlan(board, 'moving', ['a'])(oldMoving[cells]);
          expect(dates(moved, 'next')).toEqual([...oldMoving.slice(0, cells), ...oldNext.slice(cells)]);
          expect(dates(moved, 'last')).toEqual(personTaskDates(board.tasks[2], initial.last, 'a'));
          assertOthersUnchanged(board, moved, ['a']);
          assertSchedule(moved);
          expect(calculateSchedule(JSON.parse(JSON.stringify(moved)))).toEqual(calculateSchedule(moved));
        });
  }

test('오른쪽 이동도 뒤 업무의 의도적인 시작 제한을 없애지 않음', () => {
  const before = auditBoard();
  before.tasks[5].earliestStart = '2026-10-12';
  const initial = calculateSchedule(before);
  const after = createMovePlan(before, 'demo-4', ['backend'])('2026-09-23');
  expect(calculateSchedule(after)['demo-5']).toEqual(initial['demo-5']);
  assertOthersUnchanged(before, after, ['backend']);
  assertSchedule(after);
});
