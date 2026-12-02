import { expect, test } from './scheduleFixtures';
import { appendTaskLines } from '../src/bulkTasks';
import { assignDateRange } from '../src/rangeAssignment';
import { assertSchedule } from './scheduleInvariants';
import { fixture, write, state, selectRange, assignPeople } from './rangeTestHelpers';

test(
  '1,000개 업무 제한까지 일괄 생성·저장·검색·범위 배정 후 1개 초과 거부',
  { tag: '@scenario-C080' },
  async ({ page, request }, info) => {
    test.setTimeout(90000);
    const data = fixture();
    data.tasks = [];
    let next = appendTaskLines(
      data,
      Array.from({ length: 1000 }, (_, i) => `최대 업무 ${String(i + 1).padStart(4, '0')}`).join('\n'),
      { categoryId: 'cat', type: 'BE', notes: '' },
    );
    const start = Date.now();
    await write(request, next);
    await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.goto('/workspace/schedule-test');
    await expect(page.locator('.task-row')).toHaveCount(1000);
    const renderedMs = Date.now() - start;
    await page.getByLabel('업무 검색').fill('최대 업무 0500');
    await expect(page.locator('.task-row')).toHaveCount(1);
    const id = next.tasks[499].id;
    await selectRange(page, id, '2026-09-07', '2026-09-11');
    await assignPeople(page, ['김하늘']);
    const saved = await state(request);
    expect(saved.data.tasks).toHaveLength(1000);
    expect(saved.schedule[id].personDates!.a).toHaveLength(5);
    assertSchedule(saved.data, saved.schedule);
    expect(() => appendTaskLines(saved.data, '1001번', { categoryId: 'cat', type: 'BE', notes: '' })).toThrow('0개');
    await info.attach('render-metric', {
      body: JSON.stringify({ tasks: 1000, saveLoadRenderMs: renderedMs }),
      contentType: 'application/json',
    });
  },
);

test('260일 최대 배정·261일 거부·모든 사람 휴가·잘못된 날짜는 원본 보존', async ({ request }) => {
  const data = fixture();
  const before = await write(request, data);
  const maximum = assignDateRange(data, 'pending', ['a'], '2026-09-07', '2027-09-03');
  expect(maximum.tasks[0].duration).toBe(260);
  const saved = await write(request, maximum);
  assertSchedule(saved.data, saved.schedule);
  expect(() => assignDateRange(data, 'pending', ['a'], '2026-09-07', '2027-09-06')).toThrow('1~260');
  for (const [from, to] of [
    ['2026-09-11', '2026-09-07'],
    ['2026-02-30', '2026-03-02'],
    ['1999-12-31', '2000-01-03'],
  ])
    expect(() => assignDateRange(data, 'pending', ['a'], from, to)).toThrow();
  expect(data).toEqual(before.data);
  const blocked = {
    ...data,
    leaves: data.people.map(p => ({
      id: `leave-${p.id}`,
      personId: p.id,
      start: '2026-09-07',
      end: '2026-09-11',
      label: '팀 휴가',
    })),
  };
  const original = structuredClone(blocked);
  expect(() =>
    assignDateRange(
      blocked,
      'pending',
      blocked.people.map(p => p.id),
      '2026-09-07',
      '2026-09-11',
    ),
  ).toThrow('일할 수 있는 날');
  expect(blocked).toEqual(original);
});
