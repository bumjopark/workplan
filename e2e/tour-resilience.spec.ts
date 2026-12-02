import { expect, test, type Page } from '@playwright/test';
import { workloadBoard } from '../tests/workloadFixture';
import { demoState } from '../src/demo';
import type { Board } from '../src/types';

const next = (page: Page) => page.getByRole('button', { name: '다음 단계', exact: true }).click();
const step = (page: Page, id: string) => expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', id);
async function restore(page: Page, board: Board) {
  await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
  await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(board)) });
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

for (const [width, height] of [
  [320, 568],
  [844, 390],
  [768, 1024],
])
  test(
    `안내 중 WBS 표 입력·저장은 작은 화면과 가로 화면에서도 가능 ${width}x${height}`,
    { tag: '@scenario-C294' },
    async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/demo');
      for (let i = 0; i < 2; i++) await next(page);
      await step(page, 'wbs-table');
      for (const [name, value] of [
        ['사용자 흐름 설계 책임', '제품 담당'],
        ['사용자 흐름 설계 산출물', '요구사항 정의서'],
        ['사용자 흐름 설계 완료 기준', '검토 완료'],
      ]) {
        await page.getByRole('button', { name, exact: true }).click();
        await page.getByRole('textbox', { name, exact: true }).fill(value);
        await page.getByRole('textbox', { name, exact: true }).press('Enter');
        await expect(page.getByRole('button', { name, exact: true })).toHaveText(value);
      }
      await expect(page.locator('.tutorial-complete')).toBeVisible();
      await page.screenshot({ path: info.outputPath('wbs-table.png') });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    },
  );

test(
  '긴 일정의 월별 안내는 36개월 페이지로 나눠 끝까지 계속할 수 있다',
  { tag: '@scenario-C409' },
  async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/demo');
    const board = workloadBoard();
    board.tasks[2].earliestStart = '2030-09-02';
    await restore(page, board);
    for (let i = 0; i < 4; i++) await next(page);
    await step(page, 'workload-monthly');
    await page.getByLabel('인력·공수 단위').selectOption('monthly');
    await expect(page.getByLabel('인력·공수 기간')).toHaveValue('project');
    await expect(page.locator('.workload-period')).toContainText('최대 36개월씩');
    await page.getByRole('button', { name: '다음 36개월', exact: true }).click();
    await expect(page.locator('.workload-period')).toContainText('2/2페이지');
    await next(page);
    await step(page, 'workload-tasks');
    await page.getByLabel('인력·공수 보기').selectOption('tasks');
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    expect(errors).toEqual([]);
  },
);

test(
  '업무가 많은 일정도 WBS 표 안내가 멈추지 않고 다음 단계로 계속할 수 있다',
  { tag: '@scenario-C296' },
  async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/demo');
    const board = demoState().data;
    board.categories = board.categories.slice(0, 1);
    board.tasks = Array.from({ length: 500 }, (_, i) => ({
      ...board.tasks[0],
      id: `task-${i}`,
      title: `업무 ${i + 1}`,
      assigneeIds: [],
      duration: null,
    }));
    await restore(page, board);
    for (let i = 0; i < 2; i++) await next(page);
    await step(page, 'wbs-table');
    await expect(page.locator('.wbs-row')).toHaveCount(500);
    expect(errors).toEqual([]);
    await next(page);
    await step(page, 'workload');
    await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
    await expect(page.locator('.tutorial-card')).toHaveCount(0);
    await page.getByRole('tab', { name: '일정', exact: true }).click();
    await expect(page.locator('.task-row')).toHaveCount(500);
    expect(errors).toEqual([]);
  },
);

test(
  '공수 입력 중 코스 변경·이전 단계·다른 메뉴 복귀는 입력을 지키고 안내만 종료할 수 있다',
  { tag: '@scenario-C297' },
  async ({ page }) => {
    await page.goto('/demo');
    await page.getByLabel('체험 코스').selectOption('workload');
    await step(page, 'workload');
    const amount = page.getByLabel('방향 정리 디자인 투입률', { exact: true });
    await amount.fill('75');
    await page.getByLabel('체험 코스', { exact: true }).selectOption('schedule');
    await step(page, 'workload');
    await expect(page.getByLabel('체험 코스', { exact: true })).toHaveValue('workload');
    await expect(page.locator('.tutorial-notice')).toContainText('저장하거나 취소');
    await expect(amount).toHaveValue('75');
    await page.getByRole('button', { name: '다음 단계', exact: true }).click();
    await step(page, 'workload-monthly');
    await expect(amount).toHaveValue('75');
    await page.getByRole('button', { name: '이전 단계', exact: true }).click();
    await step(page, 'workload');
    await expect(amount).toHaveValue('75');
    await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
    await expect(amount).toHaveValue('75');
    await page.getByRole('button', { name: '투입량 저장', exact: true }).click();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
    await expect(amount).toHaveValue('75');
  },
);
