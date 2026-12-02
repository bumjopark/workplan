import { test, expect } from './scheduleFixtures';
import { applyPersonChange } from '../src/personChanges';
import { calculateSchedule } from '../src/scheduling';
import { assertSchedule } from './scheduleInvariants';
import { fixture, write } from './rangeTestHelpers';

test('100명·1000업무를 한 번에 미루고 서버 계산과 일치', async ({ request }, info) => {
  test.setTimeout(120000);
  const b = fixture();
  b.people = Array.from({ length: 100 }, (_, i) => ({ ...b.people[0], id: `person-${i}`, name: `담당자 ${i}` }));
  b.tasks = Array.from({ length: 1000 }, (_, i) => ({
    ...b.tasks[1],
    id: `task-${i}`,
    assigneeIds: [b.people[i % 100].id],
    duration: 20,
  }));
  const before = calculateSchedule(b),
    start = performance.now();
  const next = applyPersonChange(b, {
    mode: 'shift',
    personId: b.people[0].id,
    personIds: b.people.map(p => p.id),
    start: '2026-09-07',
    end: '2026-09-10',
    shiftDays: 3,
    label: '',
    id: 'all',
  }).board;
  const elapsed = performance.now() - start;
  expect(next.plan!.length).toBe(1000);
  const saved = await write(request, next);
  assertSchedule(saved.data, saved.schedule);
  for (let i = 0; i < 100; i++) {
    const result = saved.schedule[`task-${i}`];
    expect(result.start).toBe('2026-09-10');
    expect(result.dates.length).toBe(before[`task-${i}`].dates.length);
  }
  await info.attach('bulk-metric', {
    body: JSON.stringify({ people: 100, tasks: 1000, computeMs: elapsed }),
    contentType: 'application/json',
  });
});

test('다중 조정의 한 명이 날짜 상한을 넘으면 입력 데이터 보존', () => {
  const b = fixture();
  b.startDate = '2100-12-28';
  b.tasks = b.tasks.slice(1, 3).map((t, i) => ({ ...t, duration: i ? 4 : 1, earliestStart: '2100-12-28' }));
  const before = JSON.stringify(b);
  expect(() =>
    applyPersonChange(b, {
      mode: 'shift',
      personId: 'a',
      personIds: ['a', 'b'],
      start: '',
      end: '',
      id: 'all',
      label: '',
      shiftDays: 1,
    }),
  ).toThrow(/이도윤.*2100/);
  expect(JSON.stringify(b)).toBe(before);
});

test('여러 담당자의 비워 두기로 개수 제한을 초과하면 부분 적용 없음', () => {
  const b = fixture();
  b.people = Array.from({ length: 100 }, (_, i) => ({ ...b.people[0], id: `p-${i}` }));
  b.tasks = [];
  b.reservedTimes = Array.from({ length: 999 }, (_, i) => ({
    id: `r-${i}`,
    personId: b.people[i % 100].id,
    start: `2026-09-${String(1 + Math.floor(i / 100)).padStart(2, '0')}`,
    end: `2026-09-${String(1 + Math.floor(i / 100)).padStart(2, '0')}`,
    label: '비움',
  }));
  const before = JSON.stringify(b);
  expect(() =>
    applyPersonChange(b, {
      mode: 'reserve',
      personId: 'p-0',
      personIds: ['p-0', 'p-1'],
      start: '2026-09-21',
      end: '2026-09-21',
      id: 'batch',
      label: '비움',
    }),
  ).toThrow('1,000');
  expect(JSON.stringify(b)).toBe(before);
});

for (const days of [0, -1, 1.5, 261, NaN])
  test(`다중 미루기 잘못된 일수 ${days}는 기간 안내`, () => {
    expect(() =>
      applyPersonChange(fixture(), {
        mode: 'shift',
        personId: 'a',
        personIds: ['a', 'b'],
        start: '',
        end: '',
        id: 'batch',
        label: '',
        shiftDays: days,
      }),
    ).toThrow('1~260');
  });
