import { expect, test } from './scheduleFixtures';
import { shiftPeopleSchedule } from '../src/personSchedule';
import { calculateSchedule } from '../src/scheduling';
import { limits } from '../src/boardContract';
import { assertOthersUnchanged, assertSchedule } from './scheduleInvariants';
import { fixture, state, write } from './rangeTestHelpers';

for (const overlap of [false, true])
  test(`1,000개 공동 업무 일괄 미루기: 계산 한도 안에서 구간 폭증 없음 ${overlap}`, async ({ request }, info) => {
    test.setTimeout(120000);
    const board = fixture();
    board.allowOverlap = overlap;
    // At the new aggregate budget: 1,000 tasks × 2 people × 150 workdays.
    // The per-task 260-day limit does not override the workspace compute budget.
    const duration = overlap ? Math.floor(limits.schedulePersonDays / (1000 * 2)) : 1;
    board.tasks = Array.from({ length: 1000 }, (_, i) => ({
      ...board.tasks[1],
      id: `large-${i}`,
      assigneeIds: ['a', 'b'],
      duration,
    }));
    const original = calculateSchedule(board),
      start = Date.now();
    const next = shiftPeopleSchedule(board, [{ personId: 'a', days: 5 }]),
      elapsed = Date.now() - start;
    expect(next.plan!.length).toBeLessThanOrEqual(2000);
    assertOthersUnchanged(board, next, ['a']);
    const saved = await write(request, next);
    assertSchedule(saved.data, saved.schedule);
    expect(saved.schedule['large-0'].personDates!.a[0]).toBe('2026-09-14');
    expect(saved.schedule['large-0'].personDates!.b).toEqual(original['large-0'].dates);
    await info.attach('metric', {
      body: JSON.stringify({ tasks: 1000, duration, overlap, computeMs: elapsed, planParts: next.plan!.length }),
      contentType: 'application/json',
    });
  });

test('개별 업무 한도 안이어도 총 배정 계산량을 넘으면 TS·API가 거절하고 저장본은 보존', async ({ request }) => {
  const board = fixture();
  board.allowOverlap = true;
  board.tasks = Array.from({ length: 1000 }, (_, i) => ({
    ...board.tasks[1],
    id: `large-${i}`,
    assigneeIds: ['a', 'b'],
    duration: 260,
  }));
  expect(() => calculateSchedule(board)).toThrow('계산량');
  const before = await state(request);
  const response = await request.put('/api/state?workspace=schedule-test', {
    data: { revision: before.revision, data: board },
  });
  expect(response.status()).toBe(400);
  expect((await response.json()).error).toContain('계산량');
  expect(await state(request)).toEqual(before);
});
