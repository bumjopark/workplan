import { test, expect } from '@playwright/test';
import { auditBoard } from './coreAuditFixtures';
import { calculateSchedule, prepareEdit, shiftWeekdays } from '../src/scheduling';
import { applyWbsRows, currentSource, effortTotals } from '../src/projectDocuments';
import { legacyData } from './legacyDocuments';
import type { DocumentRow, DocumentData } from '../src/projectDocuments';
import { absenceReasons, loadSummary, monthlyMM, personLoadDays, workload } from '../src/workload';
import { removePerson } from '../src/teamChanges';
import { validateLocalBoard } from '../src/validateLocalBoard';
import type { Board, BoardState } from '../src/types';

const blankDocument = (kind: DocumentData['kind'], title: string): DocumentData => ({
  ...legacyData(kind),
  title,
  rows: [],
});
const newRow = (title: string, parentId: string | null = null): DocumentRow => ({
  ...legacyData().rows[0],
  id: crypto.randomUUID(),
  targetId: crypto.randomUUID(),
  title,
  parentId,
  notes: '',
});

const stateFor = (data: Board): BoardState => ({
  data,
  schedule: calculateSchedule(data),
  revision: 1,
  history: [],
  updatedAt: '2026-09-30T00:00:00Z',
});

for (const kind of ['fresh', 'partial', 'mixed', 'overlap'])
  test(`workload metadata leaves every scheduled date unchanged: ${kind}`, () => {
    const board = auditBoard(kind),
      before = calculateSchedule(board);
    const updated = prepareEdit(board, {
      ...board,
      people: board.people.map(p => ({ ...p, dailyMinutes: 360 })),
      tasks: board.tasks.map(t => ({ ...t, load: Object.fromEntries(t.assigneeIds.map(id => [id, 50])) })),
    });
    validateLocalBoard(updated);
    expect(calculateSchedule(updated)).toEqual(before);
    const entries = workload(stateFor(updated));
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every(e => e.minutes === 180)).toBe(true);
  });

test('two full assignments are 200%, two halves are 100%, unspecified legacy overlap remains unknown', () => {
  const board = auditBoard('fresh');
  board.people = [board.people[0]];
  const person = board.people[0].id;
  board.tasks = board.tasks.slice(0, 2).map(t => ({
    ...t,
    assigneeIds: [person],
    duration: 5,
    earliestStart: '2026-09-14',
    allocations: undefined,
    participation: undefined,
  }));
  board.allowOverlap = true;
  delete board.plan;
  board.leaves = [];
  board.holidays = [];
  const old = workload(stateFor(board));
  expect(old.every(e => e.percent === null)).toBe(true);
  expect(monthlyMM(old, person, ['2026-09'], 160)).toEqual({ '2026-09': null });
  board.tasks = board.tasks.map(t => ({ ...t, load: { [person]: 100 } }));
  let entries = workload(stateFor(board));
  expect(personLoadDays(board, entries, person, '2026-09-14', '2026-09-14')[0]).toMatchObject({
    minutes: 960,
    capacity: 480,
  });
  board.tasks = board.tasks.map(t => ({ ...t, load: { [person]: 50 } }));
  entries = workload(stateFor(board));
  expect(personLoadDays(board, entries, person, '2026-09-14', '2026-09-14')[0]).toMatchObject({
    minutes: 480,
    capacity: 480,
  });
  expect(monthlyMM(entries, person, ['2026-09'], 160)).toEqual({ '2026-09': 250 });
  board.leaves = [
    { id: 'leave', personId: person, start: '2026-09-14', end: '2026-09-14', label: '표시 휴가', reschedule: false },
  ];
  expect(personLoadDays(board, entries, person, '2026-09-14', '2026-09-14')[0]).toMatchObject({
    capacity: 0,
    minutes: 480,
  });
});

test('WBS import adds once, remains unassigned without resource data and preserves other dates', () => {
  const before = auditBoard('mixed'),
    schedule = calculateSchedule(before),
    data = blankDocument('wbs', '테스트');
  const group = newRow('묶음'),
    row = newRow('새 업무', group.id);
  row.start = '2026-10-01';
  row.end = '2026-10-12';
  data.rows = [group, row];
  const first = applyWbsRows(before, data, [group.id, row.id], true),
    second = applyWbsRows(first, data, [row.id], true);
  expect(second).toEqual(first);
  expect(first.tasks).toHaveLength(before.tasks.length + 1);
  expect(first.tasks.at(-1)).toMatchObject({ title: '새 업무', assigneeIds: [], duration: null });
  expect(calculateSchedule(first)).toEqual(schedule);
  expect(currentSource(data, row, stateFor(first))?.title).toBe('새 업무');
});

test('WBS metadata imports and cloned versions reuse linked task identities', () => {
  const state = stateFor(auditBoard('mixed')),
    doc = legacyData();
  doc.rows[1].taskIds = ['demo-3'];
  const row = doc.rows.find(r => r.taskIds[0] === 'demo-3')!;
  row.title = '협의한 이름';
  row.notes = '합의 내용';
  const next = applyWbsRows(state.data, doc, [row.id], false);
  expect(next.tasks).toHaveLength(state.data.tasks.length);
  expect(calculateSchedule(next)).toEqual(state.schedule);
  expect(next.tasks.find(t => t.id === 'demo-3')).toMatchObject({ title: '협의한 이름', notes: '합의 내용' });
  expect(applyWbsRows(next, structuredClone(doc), [row.id], false)).toEqual(next);
});

test('month boundaries, calendar capacity and work-free intervals are explicit', () => {
  const board = auditBoard('fresh'),
    person = board.people[0].id;
  board.holidays = [{ date: '2026-09-15', name: '공휴일' }];
  board.leaves = [];
  board.reservedTimes = [
    { id: 'reserve', personId: person, start: '2026-09-16', end: '2026-09-16', label: '비워 두기' },
  ];
  expect(personLoadDays(board, [], person, '2026-09-14', '2026-09-20').map(d => d.capacity)).toEqual([
    480, 0, 0, 480, 480, 0, 0,
  ]);
});

test('An archived row linked to several tasks cannot overwrite their schedule', () => {
  const board = auditBoard('mixed'),
    before = structuredClone(board),
    doc = legacyData();
  doc.rows[1].taskIds = board.tasks.slice(0, 2).map(task => task.id);
  expect(() => applyWbsRows(board, doc, [doc.rows[1].id], true)).toThrow(/묶은 항목/);
  expect(board).toEqual(before);
});

test('WBS assigned imports use the existing holiday-aware engine and are repeatable', () => {
  const board = auditBoard('fresh');
  board.tasks = [];
  delete board.plan;
  board.holidays = [{ date: '2026-10-05', name: '휴무' }];
  board.leaves = [];
  const data = blankDocument('wbs', '배정');
  const row = newRow('신규');
  Object.assign(row, { personId: board.people[0].id, start: '2026-10-02', end: '2026-10-02', days: 3 });
  data.rows = [row];
  const next = applyWbsRows(board, data, [row.id], true);
  expect(calculateSchedule(next)[row.targetId].dates).toEqual(['2026-10-02', '2026-10-06', '2026-10-07']);
  expect(applyWbsRows(next, data, [row.id], true)).toEqual(next);
});

test('담당자 인계는 명시한 투입률을 전달하고 삭제된 담당자 참조를 남기지 않는다', () => {
  const board = auditBoard('rated');
  const next = removePerson(board, 'design', 'frontend');
  validateLocalBoard(next);
  expect(next.tasks.find(t => t.id === 'demo-1')?.load).toEqual({ frontend: 50 });
  expect(next.tasks.every(t => !Object.hasOwn(t.load ?? {}, 'design'))).toBe(true);
});

test('대량 배정은 계산 상한에서 안내하고 기간·담당자를 좁히면 같은 비율로 조회한다', () => {
  const data = auditBoard('fresh');
  data.people = data.people.slice(0, 2);
  const dates = Array.from({ length: 260 }, (_, i) => shiftWeekdays('2026-01-01', i));
  data.tasks = Array.from({ length: 1000 }, (_, i) => ({
    ...data.tasks[0],
    id: `many-${i}`,
    assigneeIds: data.people.map(p => p.id),
    duration: 260,
    load: Object.fromEntries(data.people.map(p => [p.id, 10])),
  }));
  const schedule = Object.fromEntries(data.tasks.map(t => [t.id, { start: dates[0], end: dates.at(-1)!, dates }]));
  const state = { data, schedule };
  expect(() => workload(state)).toThrow(/담당자 한 명/);
  const entries = workload(state, { personId: data.people[0].id, from: '2026-01-01', to: '2026-01-07' });
  expect(entries).toHaveLength(5000);
  expect(entries.every(e => e.minutes === 48)).toBe(true);
});

test('미정과 명시적 0은 구분하며 공수 합계는 정수 천분율로 계산한다', () => {
  const data = blankDocument('effort', '견적');
  data.months = ['2026-09', '2026-10'];
  data.rows = [
    { ...newRow('기획'), values: { '2026-09': 100, '2026-10': 0 } },
    { ...newRow('개발'), values: { '2026-09': 200 } },
  ];
  expect(effortTotals(data)).toEqual({ milli: 300, missing: 1, invalid: 0, hours: 48 });
  expect(effortTotals(data, '2026-10')).toEqual({ milli: 0, missing: 1, invalid: 0, hours: 0 });
  data.hoursPerMonth = 200;
  expect(effortTotals(data)).toEqual({ milli: 300, missing: 1, invalid: 0, hours: 60 });
});

test('기간 총합에 여유가 있어도 초과일과 미정일은 상쇄하지 않는다', () => {
  const summary = loadSummary([
    { date: '2026-09-14', minutes: 960, capacity: 480, unknown: true, entries: [] },
    { date: '2026-09-15', minutes: 0, capacity: 480, unknown: false, entries: [] },
    { date: '2026-09-16', minutes: 60, capacity: 0, unknown: false, entries: [] },
  ]);
  expect(summary).toEqual({ minutes: 1020, capacity: 960, percent: 106.25, unknown: 1, over: 2 });
  expect(
    loadSummary([{ date: '2026-09-14', minutes: 0, capacity: 0, unknown: false, entries: [] }]).percent,
  ).toBeNull();
});

test('휴가·비워 두기·공통 휴무의 겹친 사유를 빠뜨리지 않는다', () => {
  const board = auditBoard('fresh'),
    person = board.people[0].id;
  board.holidays = [{ date: '2026-09-14', name: '창립일' }];
  board.leaves = [
    { id: 'leave', personId: person, start: '2026-09-14', end: '2026-09-14', label: '연차', reschedule: false },
  ];
  board.reservedTimes = [{ id: 'hold', personId: person, start: '2026-09-14', end: '2026-09-14', label: '교육' }];
  expect(absenceReasons(board, person, '2026-09-14')).toEqual([
    '공통 휴무 · 창립일',
    '휴가 · 연차 (일정 유지)',
    '비워 두기 · 교육',
  ]);
});

test('유효하지 않은 공수 입력이 있는 합계는 잘못된 수치를 표시하지 않도록 구분한다', () => {
  const data = blankDocument('effort', '검증 중인 초안');
  data.months = ['2026-10'];
  data.rows = [newRow('유효'), newRow('오류'), newRow('미정')];
  data.rows[0].values['2026-10'] = 100;
  for (const invalid of [-1000, 0.4, 1000001]) {
    data.rows[1].values['2026-10'] = invalid;
    expect(effortTotals(data)).toEqual({ milli: 100, hours: 16, missing: 1, invalid: 1 });
  }
});
