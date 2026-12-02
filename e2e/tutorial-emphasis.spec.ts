import { expect, test, type Page } from '@playwright/test';
import { highlighted, uncovered, tutorialMoveTarget, moveTutorialBar } from './tutorialTestHelpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const next = (page: Page) => button(page, '다음 단계').click();

for (const width of [1440, 390])
  test(
    `입력→저장·표 칸 입력·초안 생성의 강조가 실제 행동을 따라간다 ${width}`,
    { tag: '@scenario-C299' },
    async ({ page }, info) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      const errors: string[] = [],
        api: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('request', r => {
        if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
      });
      await page.goto('/demo');
      await next(page);
      await next(page);
      const capture = async (name: string) => {
        await expect(page.locator('.tutorial-layer mask, .tutorial-layer > rect')).toHaveCount(0);
        await expect(page.locator('.tutorial-layer')).toHaveCSS('pointer-events', 'none');
        await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
      };
      const deliverable = button(page, '사용자 흐름 설계 산출물');
      await highlighted(page, deliverable, true);
      await uncovered(page, deliverable);
      await capture('01-wbs-table');
      await deliverable.click();
      const field = page.getByRole('textbox', { name: '사용자 흐름 설계 산출물', exact: true });
      await highlighted(page, field, true);
      await uncovered(page, field);
      await capture('02-wbs-field');
      await field.fill('검토된 요구사항 정의서');
      await field.press('Enter');
      // On a phone the next column starts outside the table's scroll view; the guide clips hidden targets.
      await button(page, '사용자 흐름 설계 완료 기준').scrollIntoViewIfNeeded();
      await highlighted(page, button(page, '사용자 흐름 설계 완료 기준'));
      await button(page, '사용자 흐름 설계 완료 기준').click();
      await page.getByRole('textbox', { name: '사용자 흐름 설계 완료 기준', exact: true }).fill('팀원 검토 완료');
      await page.getByRole('textbox', { name: '사용자 흐름 설계 완료 기준', exact: true }).press('Enter');
      await expect(page.locator('.tutorial-complete')).toBeVisible();
      await capture('03-wbs-done');
      await next(page);
      const rate = page.getByLabel('방향 정리 디자인 투입률', { exact: true });
      await highlighted(page, rate, true);
      await uncovered(page, rate);
      await capture('04-workload-input');
      await rate.fill('50');
      await highlighted(page, button(page, '투입량 저장'), true);
      await highlighted(page, rate);
      await capture('05-workload-save');
      await button(page, '투입량 저장').click();
      await expect(page.locator('.tutorial-complete')).toBeVisible();
      await expect(page.locator('.tutorial-focus')).toHaveCount(0);
      await rate.fill('75');
      await expect(page.locator('.tutorial-complete')).toHaveCount(0);
      await highlighted(page, button(page, '투입량 저장'), true);
      await uncovered(page, button(page, '투입량 입력 취소'));
      await button(page, '투입량 저장').click();
      await expect(page.locator('.tutorial-complete')).toBeVisible();
      await next(page);
      await highlighted(page, page.getByLabel('인력·공수 단위'), true);
      await capture('08-monthly');
      await page.getByLabel('인력·공수 단위').selectOption('monthly');
      await expect(page.locator('.tutorial-complete')).toBeVisible();
      await next(page);
      await highlighted(page, page.getByLabel('인력·공수 보기'), true);
      await uncovered(page, page.getByLabel('인력·공수 보기'));
      await page.getByLabel('인력·공수 보기').selectOption('tasks');
      await expect(page.locator('.tutorial-complete')).toBeVisible();
      await capture('09-task-totals');
      expect(errors).toEqual([]);
      expect(api).toEqual([]);
    },
  );

test(
  '손 시범은 두 번만 보이고 데이터를 바꾸지 않으며 실제 누르기부터 사라진다',
  { tag: '@scenario-C300' },
  async ({ page }, info) => {
    await page.goto('/demo');
    await next(page);
    const gesture = page.locator('.tutorial-gesture');
    await expect(gesture).toHaveCount(1);
    const dates = () =>
      page
        .locator('.task-row')
        .evaluateAll(rows => rows.map(row => [row.getAttribute('data-start'), row.getAttribute('data-end')]));
    const before = await dates();
    await page.screenshot({ path: info.outputPath('hand-example.png') });
    await expect(gesture).toHaveCount(0, { timeout: 5000 });
    expect(await dates()).toEqual(before);
    await button(page, '이전 단계').click();
    await next(page);
    await expect(gesture).toHaveCount(1);
    const bar = page.locator('.task-row[data-task-id="demo-1"] .task-bar').first();
    const target = await tutorialMoveTarget(page, bar);
    await moveTutorialBar(page, bar, target.date, async () => {
      await expect(gesture).toHaveCount(0);
      await expect(page.locator('.tutorial-halo').first()).toHaveCSS('animation-name', 'none');
    });
    await expect(bar).toHaveAttribute('data-date', target.date);
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    expect(await dates()).not.toEqual(before);
  },
);

test('움직임 최소화·키보드 조작과 안내 종료 시 장식 정리', { tag: '@scenario-C301' }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/demo');
  await next(page);
  await expect(page.locator('.tutorial-gesture')).toBeHidden();
  await expect(page.locator('.tutorial-halo').first()).toHaveCSS('animation-name', 'none');
  await next(page);
  await next(page);
  const rate = page.getByLabel('방향 정리 디자인 투입률', { exact: true });
  await rate.focus();
  await rate.press('ArrowDown');
  await highlighted(page, button(page, '투입량 저장'), true);
  await button(page, '투입량 저장').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.tutorial-complete')).toBeVisible();
  await button(page, '튜토리얼 건너뛰기').click();
  await expect(page.locator('.tutorial-layer')).toHaveCount(0);
});

test(
  '스크롤·다른 화면 이동 때 가려진 대상 위에 잘못된 강조를 남기지 않는다',
  { tag: '@scenario-C302' },
  async ({ page }) => {
    await page.goto('/demo');
    await next(page);
    const bar = page.locator('.task-row[data-task-id="demo-1"] .task-bar').first();
    await highlighted(page, bar, true);
    await page.locator('.timeline').evaluate(el => {
      el.scrollLeft += 1200;
    });
    await expect(page.locator('.tutorial-focus')).toHaveCount(0);
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await expect(page.locator('.tutorial-focus')).toHaveCount(0);
    await expect(page.locator('.tutorial-gesture')).toHaveCount(0);
    await button(page, '안내 화면으로 돌아가기').click();
    await highlighted(page, bar, true);
  },
);
