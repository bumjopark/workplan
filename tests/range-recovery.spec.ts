import { expect, test } from './scheduleFixtures';
import { fixture, state, write, row, selectRange } from './rangeTestHelpers';

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
});

test(
  '담당자별 보기의 빈 구간은 해당 사람을 미리 선택하고 다른 담당자는 유지',
  { tag: '@scenario-C174' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await page.getByLabel('업무 그룹').selectOption('people');
    const before = await state(request);
    await selectRange(page, 'b-work', '2026-09-16', '2026-09-18');
    await expect(page.getByRole('checkbox', { name: '이도윤', exact: true })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: '김하늘', exact: true })).not.toBeChecked();
    await expect(page.getByText('이도윤의 기존 배정을 이 구간으로 바꿉니다.', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: '이 구간에 배정', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.schedule['b-work'].personDates!.b).toEqual(['2026-09-16', '2026-09-17', '2026-09-18']);
    expect(saved.schedule['a-work']).toEqual(before.schedule['a-work']);
    expect(saved.schedule['c-work']).toEqual(before.schedule['c-work']);
  },
);

test(
  '범위 배정 저장 실패 뒤 날짜·담당자 선택 유지, 재시도 후 한 번만 저장',
  { tag: '@scenario-C175' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    const before = await state(request);
    await selectRange(page, 'pending', '2026-09-07', '2026-09-11');
    await page.getByRole('checkbox', { name: '김하늘', exact: true }).check();
    await page.getByRole('checkbox', { name: '최지우', exact: true }).check();
    await page.route('**/api/state?workspace=schedule-test', r =>
      r.request().method() === 'PUT' ? r.abort() : r.continue(),
    );
    await page.getByRole('button', { name: '이 구간에 배정', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('저장 결과');
    await expect(page.getByRole('checkbox', { name: '김하늘', exact: true })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: '최지우', exact: true })).toBeChecked();
    await expect(page.locator('.range-assignment-dates')).toContainText('9.07 → 9.11');
    expect((await state(request)).revision).toBe(before.revision);
    await page.unroute('**/api/state?workspace=schedule-test');
    await page.getByRole('button', { name: '이 구간에 배정', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.revision).toBe(before.revision + 1);
    expect(saved.data.tasks[0].allocations).toHaveLength(2);
    expect(saved.schedule.pending.personDates!.a).toHaveLength(5);
    expect(saved.schedule.pending.personDates!.c).toHaveLength(5);
    await page.reload();
    await expect(row(page).locator('.task-bar')).toHaveCount(2);
  },
);
