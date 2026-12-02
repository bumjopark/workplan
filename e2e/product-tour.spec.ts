import { expect, test, type Page } from '@playwright/test';
import { highlighted, uncovered, tutorialMoveTarget, moveTutorialBar } from './tutorialTestHelpers';

const next = (page: Page) => page.getByRole('button', { name: '다음 단계', exact: true }).click();
const step = (page: Page, id: string) => expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', id);
for (const width of [1440, 390])
  test(`전체 기능 안내를 실제 편집으로 완료 ${width}`, { tag: '@scenario-C271' }, async ({ page }, info) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    const calls: string[] = [],
      errors: string[] = [];
    page.on('request', r => {
      if (new URL(r.url()).pathname.startsWith('/api/')) calls.push(r.url());
    });
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/demo');
    await step(page, 'overview');
    await expect(page.getByRole('tab')).toHaveCount(3);
    await page.getByRole('button', { name: '체험 시작', exact: true }).click();
    await step(page, 'first-move');
    const bar = page.locator('.task-row[data-task-id="demo-1"] .task-bar').first();
    await bar.scrollIntoViewIfNeeded();
    const target = await tutorialMoveTarget(page, bar);
    await moveTutorialBar(page, bar, target.date);
    await expect(bar).toHaveAttribute('data-date', target.date);
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    await next(page);
    const schedule = () =>
      page
        .locator('.task-row')
        .evaluateAll(rows =>
          rows.map(row => [
            row.getAttribute('data-task-id'),
            row.getAttribute('data-start'),
            row.getAttribute('data-end'),
          ]),
        );
    const before = await schedule();
    await step(page, 'wbs-table');
    const cell = (name: string) => page.getByRole('button', { name, exact: true });
    await highlighted(page, cell('사용자 흐름 설계 산출물'));
    for (const [name, value] of [
      ['사용자 흐름 설계 산출물', '사용자 흐름도'],
      ['사용자 흐름 설계 완료 기준', '팀원 검토 완료'],
    ]) {
      await expect(page.locator('.tutorial-complete')).toHaveCount(0);
      await cell(name).click();
      await page.getByRole('textbox', { name, exact: true }).fill(value);
      await page.getByRole('textbox', { name, exact: true }).press('Enter');
      await expect(cell(name)).toHaveText(value);
    }
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    await page.screenshot({ path: info.outputPath('wbs-definition.png') });
    expect(await schedule()).toEqual(before);
    await next(page);
    await step(page, 'workload');
    const rate = page.getByLabel('방향 정리 디자인 투입률', { exact: true });
    await rate.fill('50');
    await highlighted(page, page.getByLabel('방향 정리 디자인 투입률', { exact: true }));
    await page.getByRole('button', { name: '이전 단계', exact: true }).click();
    await step(page, 'workload');
    await expect(page.locator('.tutorial-notice')).toContainText('저장하거나 취소');
    await page.getByRole('button', { name: '투입량 저장', exact: true }).click();
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    await expect(page.locator('.tutorial-notice')).toHaveCount(0);
    expect(await schedule()).toEqual(before);
    await next(page);
    await step(page, 'workload-monthly');
    await page.getByLabel('인력·공수 단위').selectOption('monthly');
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    await next(page);
    await step(page, 'workload-tasks');
    await highlighted(page, page.getByLabel('인력·공수 보기'), true);
    await page.getByLabel('인력·공수 보기').selectOption('tasks');
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    expect(await schedule()).toEqual(before);
    await page.screenshot({ path: info.outputPath('effort-saved.png') });
    await next(page);
    await step(page, 'complete');
    await page.getByRole('button', { name: '자유롭게 체험하기', exact: true }).click();
    await expect(page.locator('.tutorial-card')).toHaveCount(0);
    expect(calls).toEqual([]);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });

test(
  '건너뛴 단계도 준비되고 앞뒤 이동·화면 복귀·안내 종료는 입력을 잃지 않는다',
  { tag: '@scenario-C272' },
  async ({ page }) => {
    await page.goto('/demo');
    for (let i = 0; i < 2; i++) await next(page);
    await step(page, 'wbs-table');
    // A WBS cell saves when focus leaves it, so moving to the next step keeps the input.
    await page.getByRole('button', { name: '사용자 흐름 설계 산출물', exact: true }).click();
    await page.getByRole('textbox', { name: '사용자 흐름 설계 산출물', exact: true }).fill('보존할 초안');
    await next(page);
    await step(page, 'workload');
    await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await expect(page.getByRole('button', { name: '사용자 흐름 설계 산출물', exact: true })).toHaveText('보존할 초안');
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: '처음부터 체험하기', exact: true }).click();
    const ids = ['overview', 'first-move', 'wbs-table', 'workload', 'workload-monthly', 'workload-tasks', 'complete'];
    for (const id of ids.slice(1)) {
      await next(page);
      await step(page, id);
    }
    for (const id of ids.slice(0, -1).reverse()) {
      await page.getByRole('button', { name: '이전 단계', exact: true }).click();
      await step(page, id);
    }
    await next(page);
    await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
    await page.getByRole('button', { name: '안내 화면으로 돌아가기', exact: true }).click();
    await expect(page.getByRole('tab', { name: '일정', exact: true })).toHaveAttribute('aria-selected', 'true');
  },
);

test(
  '작은 모바일 화면에서 기본 안내 첫 막대를 손가락으로 옮긴다',
  { tag: '@scenario-C319' },
  async ({ browser, browserName, baseURL }) => {
    test.skip(browserName !== 'chromium', 'CDP touch injection is Chromium-only');
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 390, height: 667 },
      hasTouch: true,
      isMobile: true,
    });
    try {
      const page = await context.newPage();
      await page.goto('/demo');
      await page.getByRole('button', { name: '체험 시작', exact: true }).tap();
      const bar = page.locator('.task-row[data-task-id="demo-1"] .task-bar').first();
      await expect(bar).toBeInViewport();
      const target = await tutorialMoveTarget(page, bar),
        box = (await bar.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(20);
      const x = box.x + Math.min(6, box.width / 2),
        y = box.y + box.height / 2;
      const start = await bar.getAttribute('data-date');
      const source = (await page.locator(`.days [data-date="${start}"]`).boundingBox())!;
      const grabOffset = x - source.x;
      expect(await bar.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x, y })).toBe(true);
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 14; i++)
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: x + (i * target.pixels) / 14, y }],
        });
      // Auto-scroll can move the date cells during the gesture. Preserve where
      // the finger grabbed the first cell and release over the actual target.
      const drop = (await page.locator(`.days [data-date="${target.date}"]`).boundingBox())!;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: drop.x + grabOffset, y }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
      await expect(bar).toHaveAttribute('data-date', target.date);
      await expect(page.locator('.tutorial-complete')).toBeVisible();
      await page.getByRole('button', { name: '다음 단계', exact: true }).tap();
      await step(page, 'wbs-table');
    } finally {
      await context.close();
    }
  },
);

for (const width of [1440, 390])
  test(
    `공휴일 앞의 첫 안내는 휴일 드롭을 거부하고 다음 업무일 이동으로 완료 ${width}`,
    { tag: '@scenario-C330' },
    async ({ page }, info) => {
      await page.clock.setFixedTime(new Date('2026-10-06T12:00:00+09:00'));
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await page.goto('/demo');
      await page.getByRole('button', { name: '체험 시작', exact: true }).click();
      await step(page, 'first-move');
      await expect(page.locator('.tutorial-card')).toContainText('회색 휴일 칸에는 놓을 수 없으니 건너뛰세요');
      const row = page.locator('.task-row[data-task-id="demo-1"]'),
        bar = row.locator('.task-bar').first();
      await expect(bar).toHaveAttribute('data-date', '2026-10-08');
      await expect(page.locator('.days [data-date="2026-10-09"]')).toHaveClass(/is-holiday/);
      await expect(bar).toBeInViewport();
      await page.screenshot({ path: info.outputPath('holiday-guidance.png') });
      const positions = () =>
        page
          .locator('.task-row')
          .evaluateAll(rows =>
            rows.map(row => [
              row.getAttribute('data-task-id'),
              row.getAttribute('data-start'),
              row.getAttribute('data-end'),
            ]),
          );
      const before = await positions(),
        box = (await bar.boundingBox())!;
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 42, y, { steps: 12 });
      // The guide puts this bar beside the frozen columns, inside the drag
      // auto-scroll edge. Finish over the holiday cell wherever scrolling left it.
      const holiday = (await page.locator('.days [data-date="2026-10-09"]').boundingBox())!;
      await page.mouse.move(holiday.x + holiday.width / 2, y);
      const notice = page.locator('.drag-instruction.invalid-drop');
      await expect(notice).toContainText('휴일에는 일정을 놓을 수 없어요');
      await uncovered(page, notice);
      // DOM visibility alone passes even when the docked guide covers this notice.
      await expect
        .poll(() =>
          notice.evaluate(element => {
            const box = element.getBoundingClientRect();
            return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }),
        )
        .toBe(true);
      await page.screenshot({ path: info.outputPath('holiday-blocked.png') });
      await page.mouse.up();
      expect(await positions()).toEqual(before);
      await expect(page.locator('.tutorial-complete')).toHaveCount(0);
      // The visible columns skip weekends but still include the Friday holiday.
      await moveTutorialBar(page, bar, '2026-10-12');
      await expect(row).toHaveAttribute('data-start', '2026-10-12');
      await expect(page.locator('.tutorial-complete')).toBeVisible();
    },
  );

for (const [id, count] of [
  ['workload', 3],
  ['workload-monthly', 4],
] as const)
  test(
    `${id}: 입력 취소 후 이미 해소된 단계 이동 안내는 사라진다`,
    { tag: '@scenario-C275' },
    async ({ page }, info) => {
      await page.goto('/demo');
      for (let i = 0; i < count; i++) await next(page);
      await step(page, id);
      const input = page.getByLabel('방향 정리 디자인 투입률', { exact: true });
      const original = await input.inputValue();
      await input.fill('0.75');
      await page.getByLabel('체험 코스').selectOption('schedule');
      await step(page, id);
      await expect(page.locator('.tutorial-notice')).toContainText('저장하거나 취소');
      await page.getByRole('button', { name: '투입량 입력 취소', exact: true }).click();
      await expect(input).toHaveValue(original);
      await expect(page.locator('.tutorial-notice')).toHaveCount(0);
      await page.screenshot({ path: info.outputPath('cancel-notice.png') });
      await page.getByLabel('체험 코스').selectOption('schedule');
      await step(page, 'welcome');
    },
  );
