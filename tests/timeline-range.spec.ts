import { expect, test } from './scheduleFixtures';
import { state, write } from './rangeTestHelpers';

const initial = () => ({
  name: '긴 타임라인',
  startDate: '2026-09-01',
  people: [{ id: 'a', name: '담당자 A', color: '#5B8DEF' }],
  categories: [{ id: 'c', name: '업무' }],
  tasks: [
    {
      id: 'moving',
      title: '먼 날짜에 배정할 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: [],
      duration: null,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'next',
      title: '뒤에 이어지는 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['a'],
      duration: 4,
      earliestStart: '2027-05-11',
      notes: '',
    },
  ],
  leaves: [],
  holidays: [],
  isExample: false,
});

test.beforeEach(async ({ request }) => {
  await write(request, initial());
});

test(
  '현재 날짜에서 8개월 뒤 월말까지 스크롤하고 과거·미래 월 이동과 확대에도 범위 유지',
  { tag: '@scenario-C186' },
  async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-09-10T12:00:00'));
    await page.goto('/workspace/schedule-test');
    const last = page.locator('.days .day').last();
    await expect(last).toHaveAttribute('aria-label', '2027-05-31 업무일 설정');
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(page.locator('.months')).toContainText('2027년 5월');
    const dates = await page
      .locator('.days .day')
      .evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label')!.slice(0, 10)));
    expect(dates.every(date => ![0, 6].includes(new Date(date + 'T12:00:00').getDay()))).toBeTruthy();
    await page.getByLabel('시간 눈금').selectOption('60');
    await expect(last).toHaveAttribute('aria-label', '2027-05-31 업무일 설정');
    // Month navigation follows the visible month; return to September first.
    await page.getByRole('button', { name: '오늘', exact: true }).click();
    await expect(page.locator('.month-nav strong')).toContainText('2026년 9월');
    await page.getByRole('button', { name: '이전 달', exact: true }).click();
    await expect(page.locator('.days .day').first()).toHaveAttribute('aria-label', '2026-08-03 업무일 설정');
    await expect(last).toHaveAttribute('aria-label', '2027-05-31 업무일 설정');
    await page.getByRole('button', { name: '다음 달', exact: true }).click();
    await page.getByRole('button', { name: '다음 달', exact: true }).click();
    await expect(last).toHaveAttribute('aria-label', '2027-06-30 업무일 설정');
  },
);

test(
  '화면을 열어 둔 채 달이 바뀌면 새로고침 없이 범위와 오늘 표시 갱신',
  { tag: '@scenario-C187' },
  async ({ page }) => {
    await page.clock.install({ time: new Date('2026-09-30T23:59:58') });
    await page.goto('/workspace/schedule-test');
    await expect(page.locator('.days .day').last()).toHaveAttribute('aria-label', '2027-05-31 업무일 설정');
    await page.clock.runFor(3000);
    await expect(page.locator('.days .day').last()).toHaveAttribute('aria-label', '2027-06-30 업무일 설정');
    await expect(page.locator('.days .is-today')).toHaveAttribute('aria-label', '2026-10-01 업무일 설정');
  },
);

test('윤년 2월과 주말 월말에도 8개월 범위를 정확히 표시', { tag: '@scenario-C188' }, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-06-30T12:00:00'));
  await page.goto('/workspace/schedule-test');
  await expect(page.locator('.days .day').last()).toHaveAttribute('aria-label', '2028-02-29 업무일 설정');
  await page.getByRole('button', { name: '다음 달', exact: true }).click();
  await page.getByRole('button', { name: '다음 달', exact: true }).click();
  // April 30 is Sunday, so April 28 is the last visible workday.
  await expect(page.locator('.days .day').last()).toHaveAttribute('aria-label', '2028-04-28 업무일 설정');
});

test(
  '8개월 뒤에 업무 배정 후 긴 막대 이동은 빈자리를 채우고 충돌·휴일을 반영',
  { tag: '@scenario-C189' },
  async ({ page, request }) => {
    await page.clock.setFixedTime(new Date('2026-09-10T12:00:00'));
    await page.setViewportSize({ width: 1920, height: 1000 });
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/workspace/schedule-test');
    const moving = page.locator('.task-row[data-task-id="moving"]');
    const next = page.locator('.task-row[data-task-id="next"]');
    await moving.locator('.task-assignment-button').click();
    await page.getByRole('checkbox', { name: '담당자 A' }).check();
    await page.getByLabel('작업 기간').fill('10');
    await page.locator('.assignment-advanced summary').click();
    await page.getByLabel('시작일', { exact: true }).fill('2027-05-11');
    await page.getByRole('button', { name: '배정하기', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(moving).toHaveAttribute('data-start', '2027-05-11');
    await expect(next).toHaveAttribute('data-start', '2027-05-25');
    await page.getByRole('button', { name: '2027-05-11 업무일 설정', exact: true }).scrollIntoViewIfNeeded();
    const bar = moving.locator('.task-bar');
    await bar.scrollIntoViewIfNeeded();
    const box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + 12, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + 54, box.y + 12, { steps: 12 });
    await expect(moving).toHaveAttribute('data-start', '2027-05-12');
    await expect(next).toHaveAttribute('data-start', '2027-05-11');
    await expect(next.locator('.task-bar')).toHaveCount(2);
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    let saved = await state(request);
    expect(saved.schedule.moving.start).toBe('2027-05-12');
    expect(saved.schedule.moving.dates).toHaveLength(10);
    expect(saved.schedule.next.dates).toEqual(['2027-05-11', '2027-05-26', '2027-05-27', '2027-05-28']);
    await page.getByRole('button', { name: '2027-05-13 업무일 설정', exact: true }).click();
    await page.getByRole('button', { name: /^휴일/ }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.locator('.closed-day-column[data-date="2027-05-13"]')).toBeVisible();
    await expect(page.locator('.vacation-day[data-date="2027-05-13"]')).toBeDisabled();
    await expect(moving).toHaveAttribute('data-end', '2027-05-26');
    saved = await state(request);
    expect(saved.schedule.moving.dates).not.toContain('2027-05-13');
    expect(saved.schedule.next.end).toBe('2027-05-31');
    await page.screenshot({ path: test.info().outputPath('moa-eight-month-timeline.png') });
    await page.reload();
    await expect(moving).toHaveAttribute('data-end', '2027-05-26');
    await expect(page.locator('.days .day').last()).toHaveAttribute('aria-label', '2027-05-31 업무일 설정');
    expect(errors).toEqual([]);
  },
);

test(
  '날짜 없이 뒤에 배정할 때 기존 업무의 지정된 시작일 보존',
  { tag: '@scenario-C190' },
  async ({ page, request }) => {
    const current = await state(request);
    current.data.tasks[1].earliestStart = '2026-09-07';
    await write(request, current.data);
    await page.clock.setFixedTime(new Date('2026-09-10T12:00:00'));
    await page.goto('/workspace/schedule-test');
    await page.locator('.task-row[data-task-id="moving"] .task-assignment-button').click();
    await page.getByRole('checkbox', { name: '담당자 A' }).check();
    await page.getByLabel('작업 기간').fill('10');
    await page.getByRole('button', { name: '배정하기', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.locator('.task-row[data-task-id="next"]')).toHaveAttribute('data-start', '2026-09-07');
    await expect(page.locator('.task-row[data-task-id="moving"]')).toHaveAttribute('data-start', '2026-09-11');
  },
);
