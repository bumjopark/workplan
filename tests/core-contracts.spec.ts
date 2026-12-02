import { test, expect } from '@playwright/test';
import { auditBoard } from './coreAuditFixtures';
import { calculateSchedule, prepareEdit, reorderTask } from '../src/scheduling';
import { applyAssignment } from '../src/assignmentChanges';
import { replayIntent } from '../src/editing';
import { withoutAssignment, personTaskDates, type Board } from '../src/types';
import { removePerson } from '../src/teamChanges';
import { assertOthersUnchanged, assertSchedule } from './scheduleInvariants';
import { validateLocalBoard } from '../src/validateLocalBoard';
import { reorderRows } from '../src/rowOrder';
import { assertFormOutcome } from './coreBrowserAudit';

function check(before: Board, after: Board, people: string[]) {
  validateLocalBoard(after);
  assertSchedule(after);
  assertOthersUnchanged(before, after, people);
}

for (const kind of ['fresh', 'partial', 'mixed', 'overlap'])
  test.describe(`초기 상태 ${kind}`, () => {
    test('배정 창에서 개인 업무의 기간을 늘려도 다른 사람 날짜 유지', () => {
      const before = auditBoard(kind),
        task = before.tasks[3];
      const next = replayIntent(before, {
        kind: 'assignment',
        taskId: task.id,
        people: ['frontend'],
        duration: 7,
        participation: [],
        date: calculateSchedule(before)[task.id].start,
        dateChanged: false,
        position: '__keep',
      });
      check(before, next, ['frontend']);
      expect(personTaskDates(next.tasks[3], calculateSchedule(next)[task.id], 'frontend')).toHaveLength(7);
    });
    test('배정 창에서 개인 업무의 시작일과 기간을 함께 변경', () => {
      const before = auditBoard(kind),
        task = before.tasks[3];
      const next = replayIntent(before, {
        kind: 'assignment',
        taskId: task.id,
        people: ['frontend'],
        duration: 5,
        participation: [],
        date: '2026-09-15',
        dateChanged: true,
        position: '__keep',
      });
      check(before, next, ['frontend']);
      expect(calculateSchedule(next)[task.id].start).toBe('2026-09-15');
    });
    for (const position of ['__first', undefined])
      test(`배정 창의 작업 순서 ${position ?? '맨 뒤'}`, () => {
        const before = auditBoard(kind),
          next = reorderTask(before, 'demo-3', position);
        check(before, next, ['frontend']);
        if (kind === 'overlap' && position === '__first')
          expect(calculateSchedule(next)['demo-3'].start).toBe(before.startDate);
        else assertFormOutcome(before, next, position === '__first' ? 'first' : 'last');
      });
    for (const action of ['unassign', 'delete'])
      test(`개인 업무 ${action} 후 다른 담당자 날짜 유지`, () => {
        const before = auditBoard(kind);
        const next = prepareEdit(before, {
          ...before,
          tasks:
            action === 'delete'
              ? before.tasks.filter(t => t.id !== 'demo-3')
              : before.tasks.map(t => (t.id === 'demo-3' ? withoutAssignment(t) : t)),
        });
        check(before, next, ['frontend']);
        assertFormOutcome(before, next, action);
      });
    for (const replacement of [undefined, 'backend'])
      test(`담당자 제거 ${replacement ?? '미배정'}: 관계없는 사람의 날짜 유지`, () => {
        const before = auditBoard(kind),
          person = 'frontend';
        const next = removePerson(before, person, replacement);
        check(before, next, replacement ? [person, replacement] : [person]);
        assertFormOutcome(before, next, replacement ? 'handoff' : 'member');
      });
    test('이름·진행률·표시 순서를 바꿔도 업무일 불변', () => {
      const before = auditBoard(kind);
      let next = prepareEdit(before, {
        ...before,
        name: '변경된 이름',
        people: before.people.map(p => ({ ...p, name: p.name + ' 수정' })),
        tasks: before.tasks.map(t => ({
          ...t,
          title: t.title + ' 수정',
          progress: 75,
          notes: '메모',
          categoryId: 'plan',
        })),
      });
      check(before, next, []);
      expect(next.name).toBe('변경된 이름');
      expect(next.tasks.every(t => t.progress === 75 && t.notes === '메모' && t.title.endsWith(' 수정'))).toBe(true);
      next = reorderRows(next, { kind: 'task', id: 'demo-3', categoryId: 'plan', name: '업무' }, 'demo-0', false);
      check(before, next, []);
      expect(next.tasks[0].id).toBe('demo-3');
    });
    for (const change of ['shorten', 'join-later', 'remove'])
      test(`공동 업무 배정 창에서 한 사람만 ${change}`, () => {
        const before = auditBoard(kind),
          task = before.tasks.find(t => t.id === 'demo-4')!,
          person = 'frontend';
        const next = applyAssignment(before, {
          taskId: task.id,
          people: change === 'remove' ? task.assigneeIds.filter(id => id !== person) : task.assigneeIds,
          duration: task.duration!,
          participation:
            change === 'remove' ? [] : [{ personId: person, startDay: change === 'join-later' ? 3 : 1, days: 2 }],
          date: calculateSchedule(before)[task.id].start,
          dateChanged: false,
          position: '__keep',
        });
        check(before, next, [person]);
        const dates = personTaskDates(
          next.tasks.find(t => t.id === task.id)!,
          calculateSchedule(next)[task.id],
          person,
        );
        expect(dates).toHaveLength(change === 'remove' ? 0 : 2);
      });
  });

for (const kind of ['fresh', 'partial', 'mixed', 'overlap']) {
  for (const operation of ['quick', 'form', 'independent'] as const)
    test(`기간을 늘렸다 줄여도 뒤 업무를 당기지 않음: ${kind}/${operation}`, async () => {
      const { resizeScope, editIndependentAssignments, independentTask } = await import('../src/scheduling');
      let board = auditBoard(kind);
      const id = 'demo-3',
        person = 'frontend';
      const initial = board.tasks.find(t => t.id === id)!;
      const grown = resizeScope(board, id, [person], 2);
      const before = calculateSchedule(grown);
      const task = grown.tasks.find(t => t.id === id)!;
      if (operation === 'quick') board = resizeScope(grown, id, [person], -2);
      else if (operation === 'form' && !task.allocations)
        board = applyAssignment(grown, {
          taskId: id,
          people: [person],
          duration: initial.duration!,
          participation: [],
          date: before[id].start,
          dateChanged: false,
          position: '__keep',
        });
      else
        board = editIndependentAssignments(independentTask(grown, id), id, [
          { personId: person, days: initial.duration!, date: before[id].start },
        ]);
      const after = calculateSchedule(board);
      expect(
        personTaskDates(
          board.tasks.find(t => t.id === id)!,
          after[id],
          person,
        ),
      ).toHaveLength(initial.duration!);
      for (const peer of grown.tasks.filter(t => t.id !== id))
        expect(after[peer.id], peer.title).toEqual(before[peer.id]);
      check(grown, board, [person]);
    });
}

test('폼 결과 검증은 버튼만 닫히고 변경이 저장되지 않은 경우를 거부한다', async () => {
  const { assertFormOutcome, formActions } = await import('./coreBrowserAudit');
  const before = auditBoard('fresh');
  for (const action of formActions)
    expect(() => assertFormOutcome(before, structuredClone(before), action), action).toThrow();
  assertSchedule(before);
  expect(() => assertSchedule(before, {})).toThrow('server / browser schedule mismatch');
  expect(() => assertSchedule(before, undefined)).toThrow('server / browser schedule mismatch');
});
