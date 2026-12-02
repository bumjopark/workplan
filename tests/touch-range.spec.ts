import { expect, test } from './scheduleFixtures';
import { fixture, write, state } from './rangeTestHelpers';

test('터치로 빈 칸 범위 배정하고 세로 스와이프는 배정 없이 스크롤', async ({ browser, request }) => {
  test.setTimeout(60000);
  const data = fixture();
  for (let i = 0; i < 25; i++) data.tasks.push({ ...data.tasks[0], id: 'pending-' + i, title: '목록 ' + i });
  await write(request, data);
  const context = await browser.newContext({
    storageState: await request.storageState(),
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.goto(test.info().project.use.baseURL! + '/workspace/schedule-test');
  await page.locator('.task-row').first().waitFor();
  const client = await context.newCDPSession(page);
  const info = await page
    .locator('.sticky-info')
    .first()
    .evaluate(e => e.getBoundingClientRect().width);
  await page.locator('.timeline').evaluate(e => {
    e.scrollLeft = 4 * 42 - 12;
  });
  let box = (await page.locator('.task-row[data-task-id="pending"] .task-track').boundingBox())!;
  const x = info + 33,
    y = box.y + 20;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 42, y }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByRole('dialog', { name: '선택한 날짜에 배정' })).toBeVisible();
  await page.getByRole('checkbox', { name: '김하늘', exact: true }).check();
  await page.getByRole('button', { name: '이 구간에 배정' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect((await state(request)).schedule.pending.personDates!.a).toEqual(['2026-09-07', '2026-09-08']);
  const before = await state(request);
  const target = page.locator('.task-row[data-task-id="pending-3"] .task-track');
  box = (await target.boundingBox())!;
  const sy = Math.min(700, box.y + 20);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: sy }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: sy - 40 }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: sy - 160 }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => page.locator('.timeline').evaluate(e => e.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect((await state(request)).revision).toBe(before.revision);
  await context.close();
});
