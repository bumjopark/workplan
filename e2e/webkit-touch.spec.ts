import { test, expect } from '@playwright/test';
import { addDays } from '../src/types';

test('WebKit 터치 화면에서 단계 이동·날짜 선택·확정·진행률 저장', async ({ browser, browserName, baseURL }) => {
  test.skip(browserName !== 'webkit', 'Native WebKit touch coverage');
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await context.newPage(),
      errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/demo');
    await page.getByLabel('체험 코스').selectOption('schedule');
    await page.getByRole('button', { name: '체험 시작', exact: true }).tap();
    const next = () => page.getByRole('button', { name: '다음 단계', exact: true }).tap();
    for (let i = 0; i < 5; i++) await next();
    await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'shift-dates');
    const start = await page.locator('.task-row[data-task-id="demo-0"]').getAttribute('data-start');
    await page.locator(`.days [data-date="${start}"]`).tap();
    await page.locator(`.days [data-date="${addDays(start!, 1)}"]`).tap();
    await page.getByRole('button', { name: '전체 미루기 확정', exact: true }).tap();
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    await page.getByRole('button', { name: '이전 단계', exact: true }).tap();
    await next();
    for (let i = 0; i < 3; i++) await next();
    await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'progress');
    await page.locator('.task-row[data-task-id="demo-1"] .task-progress').tap();
    await page.getByRole('button', { name: '100%', exact: true }).tap();
    await page.getByRole('button', { name: '진행률 저장', exact: true }).tap();
    await expect(page.locator('.task-row[data-task-id="demo-1"] .task-progress')).toContainText('100%');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
