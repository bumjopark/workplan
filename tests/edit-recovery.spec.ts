import { expect, test } from './scheduleFixtures';
import { fixture } from './rangeTestHelpers';
import { equal, recoverDraft, mergeDraft, replayIntent, type RecoveryDraft, type EditIntent } from '../src/editing';
import { calculateSchedule, prepareEdit, createMovePlan, resizeScope, unassignScope } from '../src/scheduling';
import { assignDateRange } from '../src/rangeAssignment';
import { applyPersonChange } from '../src/personChanges';
import { dateRuns, scheduleChanges } from '../src/ScheduleChanges';
import { assertSchedule, assertOthersUnchanged } from './scheduleInvariants';
import type { Board } from '../src/types';
const draft = (base: Board, data: Board, intent?: EditIntent): RecoveryDraft => ({
  id: 'draft',
  workspace: 'schedule-test',
  description: '초안',
  base,
  data,
  intent,
});

test('JSONB가 객체 키 순서를 바꿔도 같은 초안이며 업무 순서 변경은 구분', () => {
  const sent = {
    name: '일정',
    tasks: [
      { id: 'a', notes: '' },
      { id: 'b', notes: '메모' },
    ],
  };
  const stored = {
    tasks: [
      { notes: '', id: 'a' },
      { notes: '메모', id: 'b' },
    ],
    name: '일정',
  };
  expect(equal(sent, stored)).toBe(true);
  expect(equal(sent, { ...stored, tasks: [...stored.tasks].reverse() })).toBe(false);
  expect(equal(sent, { ...stored, name: '다른 일정' })).toBe(false);
});

test('초안: 업무명과 동료의 메모·새 업무를 함께 보존', () => {
  const b = fixture(),
    mine = structuredClone(b),
    latest = structuredClone(b);
  mine.tasks[0].title = '내 업무명';
  latest.tasks[0].notes = '동료 메모';
  latest.tasks.push({ ...b.tasks[0], id: 'other', title: '동료 추가' });
  const result = recoverDraft(draft(b, mine), latest);
  expect(result.tasks[0]).toMatchObject({ title: '내 업무명', notes: '동료 메모' });
  expect(result.tasks.at(-1)?.id).toBe('other');
});
for (const field of ['title', 'notes', 'code', 'categoryId'] as const)
  test(`초안: 같은 ${field}를 서로 수정하면 덮어쓰지 않음`, () => {
    const b = fixture(),
      mine = structuredClone(b),
      latest = structuredClone(b);
    mine.tasks[0][field] = 'mine';
    latest.tasks[0][field] = 'theirs';
    expect(() => recoverDraft(draft(b, mine), latest)).toThrow('항목에 다른 사람의 변경');
  });
test('초안: 삭제된 업무·담당자·카테고리를 다시 만들지 않음', () => {
  const b = fixture(),
    mine = structuredClone(b);
  mine.tasks[0].title = '수정';
  expect(() => recoverDraft(draft(b, mine), { ...b, tasks: b.tasks.slice(1) })).toThrow('삭제');
  const add = { ...b, tasks: [...b.tasks, { ...b.tasks[0], id: 'new' }] };
  expect(() => recoverDraft(draft(b, add), { ...b, categories: [], tasks: [] })).toThrow('삭제');
  expect(() =>
    replayIntent(
      { ...b, people: b.people.slice(1), tasks: [b.tasks[0]] },
      { kind: 'range', taskId: 'pending', people: ['a'], start: '2026-09-07', end: '2026-09-08' },
    ),
  ).toThrow('삭제');
});
test('초안: 이미 저장된 업무는 중복 추가하지 않고 수정된 업무 삭제는 거부', () => {
  const b = fixture(),
    mine = { ...b, tasks: [...b.tasks, { ...b.tasks[0], id: 'new', title: '새 입력' }] };
  expect(recoverDraft(draft(b, mine), mine).tasks).toHaveLength(5);
  const latest = structuredClone(b);
  latest.tasks[0].notes = '동료';
  expect(() => recoverDraft(draft(b, { ...b, tasks: b.tasks.slice(1) }), latest)).toThrow('삭제할 수');
});
test('초안: 백업 덮어쓰기 및 의미 없는 plan 병합 차단', () => {
  const b = fixture();
  expect(() => recoverDraft({ ...draft(b, b), restore: true }, b)).toThrow('백업');
  expect(() => mergeDraft(b, createMovePlan(b, 'a-work', ['a'])('2026-09-14'), b)).toThrow('배치 순서');
});
test('응답 유실: 이미 반영된 결과는 그대로, 달라졌다면 중복 재적용 차단', () => {
  const b = fixture(),
    next = resizeScope(b, 'a-work', ['a'], 1),
    d = { ...draft(b, next, { kind: 'resize', taskId: 'a-work', people: ['a'], offset: 1 }), uncertain: next };
  expect(recoverDraft(d, next)).toBe(next);
  expect(() => recoverDraft(d, { ...next, name: '동료 변경' })).toThrow('중복 적용');
});
for (const kind of ['range', 'move', 'resize', 'unassign'] as const)
  test(`초안 ${kind}: 최신 휴무일에서 재계산, 다른 담당자는 유지`, () => {
    const b = fixture(),
      latest = prepareEdit(b, { ...b, holidays: [{ date: '2026-09-08', name: '새 휴무' }] });
    const intent: EditIntent =
      kind === 'range'
        ? { kind, taskId: 'pending', people: ['a'], start: '2026-09-07', end: '2026-09-10' }
        : kind === 'move'
          ? { kind, taskId: 'a-work', people: ['a'], date: '2026-09-14' }
          : kind === 'resize'
            ? { kind, taskId: 'a-work', people: ['a'], offset: 1 }
            : { kind, taskId: 'a-work', people: ['a'] };
    const next = recoverDraft(draft(b, b, intent), latest);
    const schedule = calculateSchedule(next);
    assertSchedule(next, schedule);
    assertOthersUnchanged(latest, next, ['a']);
    expect(schedule['a-work']?.dates ?? []).not.toContain('2026-09-08');
    expect(next.holidays).toEqual(latest.holidays);
    const expected =
      kind === 'range'
        ? assignDateRange(latest, 'pending', ['a'], '2026-09-07', '2026-09-10')
        : kind === 'move'
          ? createMovePlan(latest, 'a-work', ['a'])('2026-09-14')
          : kind === 'resize'
            ? resizeScope(latest, 'a-work', ['a'], 1)
            : unassignScope(latest, 'a-work', ['a']);
    expect(schedule).toEqual(calculateSchedule(expected));
  });
for (const mode of ['reserve', 'shift', 'leave'] as const)
  test(`초안 ${mode}: 최신 달력을 반영하고 혼합 조정의 불변 조건 유지`, () => {
    const b = fixture(),
      latest = prepareEdit(b, {
        ...b,
        holidays: [{ date: '2026-09-10', name: '휴무' }],
        leaves: [{ id: 'other', personId: 'b', start: '2026-09-09', end: '2026-09-09', label: '교육' }],
      });
    const change = { mode, personId: 'a', start: '2026-09-09', end: '2026-09-14', label: '연차', id: 'mine' };
    const result = recoverDraft(draft(b, applyPersonChange(b, change).board, { kind: 'person', change }), latest);
    assertSchedule(result, calculateSchedule(result));
    assertOthersUnchanged(latest, result, ['a']);
    expect(result.holidays).toEqual(latest.holidays);
    expect(result.leaves).toContainEqual(latest.leaves[0]);
  });
test('휴가: 비워두기와 별개로 유지, 같은 담당자 휴가 중복 및 업무일 없는 구간 거부', () => {
  const b = fixture();
  b.reservedTimes = [{ id: 'r', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '비움' }];
  const change = {
    mode: 'leave' as const,
    personId: 'a',
    start: '2026-09-09',
    end: '2026-09-11',
    label: '연차',
    id: 'l',
  };
  const added = applyPersonChange(b, change).board;
  expect(added.reservedTimes).toEqual(b.reservedTimes);
  expect(() => applyPersonChange(added, { ...change, id: 'dup' })).toThrow('겹칩니다');
  expect(() => applyPersonChange(b, { ...change, start: '2026-09-12', end: '2026-09-13' })).toThrow('업무일');
  const removed = applyPersonChange(added, { ...change, editingId: 'l', deleting: true }).board;
  expect(removed.leaves).toEqual([]);
  expect(removed.reservedTimes).toEqual(b.reservedTimes);
});
test('변경 목록: 주말 연결과 휴무·분할 구간의 일수 합계가 정확함', () => {
  expect(dateRuns(['2026-09-11', '2026-09-14', '2026-09-16'])).toEqual([
    { start: '2026-09-11', end: '2026-09-14', days: 2 },
    { start: '2026-09-16', end: '2026-09-16', days: 1 },
  ]);
  const b = fixture(),
    next = applyPersonChange(b, {
      mode: 'leave',
      id: 'l',
      personId: 'a',
      label: '연차',
      start: '2026-09-09',
      end: '2026-09-10',
    }).board;
  const changes = scheduleChanges(b, calculateSchedule(b), next, calculateSchedule(next));
  expect(changes).toHaveLength(1);
  expect(changes[0].people).toHaveLength(1);
  expect(changes[0].people[0].personId).toBe('a');
  expect(dateRuns(changes[0].people[0].to).reduce((n, r) => n + r.days, 0)).toBe(10);
});

test('휴가 하루 초안은 동료가 새로 체크한 다른 담당자도 보존', () => {
  const b = fixture(),
    latest = prepareEdit(b, {
      ...b,
      leaves: [{ id: 'other', personId: 'b', start: '2026-09-09', end: '2026-09-09', label: '연차' }],
    });
  const next = recoverDraft(draft(b, b, { kind: 'vacation-day', date: '2026-09-09', people: ['a'] }), latest);
  expect(next.leaves.map(l => l.personId).sort()).toEqual(['a', 'b']);
  assertSchedule(next, calculateSchedule(next));
});
test('인원별 배정 초안은 동료가 추가한 다른 사람의 배정을 유지', () => {
  const b = assignDateRange(fixture(), 'pending', ['a'], '2026-09-09', '2026-09-11');
  const latest = assignDateRange(b, 'pending', ['b'], '2026-09-14', '2026-09-15');
  const next = recoverDraft(
    draft(b, b, { kind: 'independent', taskId: 'pending', inputs: [{ personId: 'a', date: '2026-09-09', days: 4 }] }),
    latest,
  );
  expect(calculateSchedule(next).pending.personDates?.b).toEqual(['2026-09-14', '2026-09-15']);
  expect(calculateSchedule(next).pending.personDates?.a).toHaveLength(4);
  assertSchedule(next, calculateSchedule(next));
});
