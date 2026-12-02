import { test, expect } from '@playwright/test';
import { auditBoard } from './coreAuditFixtures';
import {
  calculateSchedule,
  createMovePlan,
  editIndependentAssignments,
  independentTask,
  resizeScope,
  setOverlapMode,
  shiftWeekdays,
  unassignScope,
} from '../src/scheduling';
import { applyAssignment } from '../src/assignmentChanges';
import { assignDateRange } from '../src/rangeAssignment';
import { personTaskDates } from '../src/types';
import { assertMovePreservesOthers, assertOthersUnchanged, assertSchedule } from './scheduleInvariants';

for (const offset of [-1, 0, 2])
  for (const mode of ['date-form', 'person-form', 'range'] as const)
    test(`날짜 입력 이동도 빈자리를 당겨 채우지 않음: ${mode}, 기간 ${offset}`, () => {
      const board = fixture();
      if (mode === 'date-form') {
        const task = board.tasks.find(t => t.id === 'demo-3')!;
        const changed = applyAssignment(board, {
          taskId: task.id,
          people: task.assigneeIds,
          duration: task.duration! + offset,
          participation: [],
          date: '2026-10-20',
          dateChanged: true,
          position: '__keep',
        });
        assertMovePreservesOthers(board, changed, task.id, ['frontend']);
      } else {
        const before = independentTask(board, 'demo-4'),
          task = before.tasks.find(t => t.id === 'demo-4')!,
          schedule = calculateSchedule(before);
        const changed =
          mode === 'range'
            ? assignDateRange(before, task.id, ['backend'], '2026-09-18', shiftWeekdays('2026-09-18', 4 + offset))
            : editIndependentAssignments(
                before,
                task.id,
                task.assigneeIds.map(personId => ({
                  personId,
                  days: personId === 'backend' ? 5 + offset : 5,
                  date: personId === 'backend' ? '2026-09-18' : personTaskDates(task, schedule[task.id], personId)[0],
                })),
              );
        assertMovePreservesOthers(before, changed, task.id, ['backend']);
      }
    });

const fixture = () => auditBoard('fresh');

for (const offset of [-1, -2, -4])
  test(`백엔드 9/22의 5일 업무를 ${offset}칸 이동: 빈 날짜에 놓으면 나머지 모든 배정 유지`, () => {
    const before = fixture(),
      initial = calculateSchedule(before);
    expect(personTaskDates(before.tasks[4], initial['demo-4'], 'backend')[0]).toBe('2026-09-22');
    const after = createMovePlan(before, 'demo-4', ['backend'])(shiftWeekdays('2026-09-22', offset));
    const schedule = calculateSchedule(after);
    expect(personTaskDates(after.tasks[4], schedule['demo-4'], 'backend')[0]).toBe(shiftWeekdays('2026-09-22', offset));
    for (const task of before.tasks)
      for (const person of task.assigneeIds) {
        if (task.id === 'demo-4' && person === 'backend') continue;
        expect(
          personTaskDates(
            after.tasks.find(t => t.id === task.id)!,
            schedule[task.id],
            person,
          ),
          `${task.id}/${person}`,
        ).toEqual(personTaskDates(task, initial[task.id], person));
      }
    assertSchedule(after);
  });

for (const offset of [-1, -2])
  test(`공동 업무 앞의 개인 업무 이동 ${offset}: 프론트엔드만 변경`, () => {
    const before = fixture(),
      after = createMovePlan(before, 'demo-3', ['frontend'])(shiftWeekdays('2026-09-16', offset));
    const schedule = calculateSchedule(after);
    expect(personTaskDates(after.tasks[3], schedule['demo-3'], 'frontend')[0]).toBe(
      shiftWeekdays('2026-09-16', offset),
    );
    assertSchedule(after);
    assertOthersUnchanged(before, after, ['frontend']);
  });

test('처음 배정된 모든 막대의 앞뒤 이동: 다른 담당자의 전체 일정 유지', () => {
  for (const overlap of [false, true]) {
    const before = { ...fixture(), allowOverlap: overlap },
      initial = calculateSchedule(before);
    for (const task of before.tasks)
      for (const person of task.assigneeIds)
        for (const offset of [-3, -1, 1, 4]) {
          const date = shiftWeekdays(personTaskDates(task, initial[task.id], person)[0], offset);
          const after = createMovePlan(before, task.id, [person])(date),
            schedule = calculateSchedule(after);
          expect(
            personTaskDates(
              after.tasks.find(t => t.id === task.id)!,
              schedule[task.id],
              person,
            )[0],
          ).toBe(date);
          assertSchedule(after);
          assertOthersUnchanged(before, after, [person]);
          assertMovePreservesOthers(before, after, task.id, [person]);
          for (const other of before.tasks.filter(t => t.id !== task.id && t.assigneeIds.includes(person))) {
            const previousDates = personTaskDates(other, initial[other.id], person);
            const nextDates = personTaskDates(
              after.tasks.find(t => t.id === other.id)!,
              schedule[other.id],
              person,
            );
            expect(nextDates.length).toBe(previousDates.length);
            if (offset <= 0 || overlap)
              nextDates.forEach((next, i) =>
                expect(next >= previousDates[i], `${other.id}/${person}: unrelated work pulled earlier`).toBe(true),
              );
          }
        }
  }
});

for (const kind of ['fresh', 'partial', 'mixed', 'overlap'])
  test(`모든 막대를 빈 뒷날짜·제자리에 놓기: 이동 방향과 담당자 범위 유지 (${kind})`, () => {
    const board = auditBoard(kind),
      initial = calculateSchedule(board);
    const emptyDate = shiftWeekdays(
      Object.values(initial)
        .map(s => s.end)
        .sort()
        .at(-1)!,
      1,
    );
    for (const task of board.tasks)
      for (const person of task.assigneeIds) {
        for (const date of [personTaskDates(task, initial[task.id], person)[0], emptyDate]) {
          const moved = createMovePlan(board, task.id, [person])(date),
            scheduled = calculateSchedule(moved);
          assertSchedule(moved);
          assertMovePreservesOthers(board, moved, task.id, [person]);
          for (const other of board.tasks)
            for (const participant of other.assigneeIds) {
              if (other.id === task.id && participant === person) continue;
              if (participant === person && date === emptyDate && !board.allowOverlap) continue;
              expect(
                personTaskDates(
                  moved.tasks.find(t => t.id === other.id)!,
                  scheduled[other.id],
                  participant,
                ),
                `${task.id}/${person} -> ${date}: ${other.id}/${participant}`,
              ).toEqual(personTaskDates(other, initial[other.id], participant));
            }
        }
      }
  });

test('자동 모드에서 충돌을 밀어낸 뒤 겹침 허용을 켜도 과거 충돌 전 날짜로 돌아가지 않음', () => {
  const board = fixture();
  for (const person of ['frontend', 'backend']) {
    const moved = createMovePlan(board, 'demo-4', [person])('2026-09-24');
    const overlapped = setOverlapMode(moved, true);
    expect(calculateSchedule(overlapped)).toEqual(calculateSchedule(moved));
    assertSchedule(overlapped);
  }
});

test('같은 개인 일정의 기간 변경·배정 해제·날짜 재배정도 다른 담당자에게 전파되지 않음', () => {
  const before = fixture();
  for (const change of [
    () => resizeScope(before, 'demo-3', ['frontend'], 3),
    () => resizeScope(before, 'demo-3', ['frontend'], -1),
    () => unassignScope(before, 'demo-3', ['frontend']),
    () => assignDateRange(before, 'demo-3', ['frontend'], '2026-09-14', '2026-09-17'),
  ]) {
    const after = change();
    assertSchedule(after);
    assertOthersUnchanged(before, after, ['frontend']);
  }
});

test('부분 참여·휴일·휴가·빈 날짜를 가진 공동 업무를 가로질러 반복 이동', () => {
  let board = auditBoard('partial');
  const before = board;
  for (const date of ['2026-09-15', '2026-09-14', '2026-09-23', '2026-09-11', '2026-10-06']) {
    board = createMovePlan(board, 'demo-3', ['frontend'])(date);
    const schedule = calculateSchedule(board);
    expect(personTaskDates(board.tasks[3], schedule['demo-3'], 'frontend')[0]).toBe(date);
    assertSchedule(board);
    assertOthersUnchanged(before, board, ['frontend']);
  }
});
