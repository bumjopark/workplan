import { test, expect } from '@playwright/test';
import { workloadBoard } from '../tests/workloadFixture';

for (const width of [390, 1440])
  test(
    `통합 표의 좁은 화면은 체험 이전 문서 없이 표시된다 ${width}`,
    { tag: '@scenario-C410' },
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      const api: string[] = [],
        errors: string[] = [];
      page.on('request', r => {
        if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
      });
      page.on('pageerror', e => errors.push(e.message));
      await page.goto('/demo');
      await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
      await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
      await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
      page.once('dialog', d => d.accept());
      await page.locator('input[type=file]').setInputFiles({
        name: 'workload.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(workloadBoard())),
      });
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
      await expect(page.locator('.legacy-documents')).toHaveCount(0);
      await page.getByLabel('인력·공수 단위').selectOption('monthly');
      await expect(page.locator('[data-workload-id="p"] [data-column="2026-10"]')).toHaveText('1.000');
      await page.getByLabel('인력·공수 보기').selectOption('tasks');
      await expect(page.locator('[data-workload-id="summary"] [data-column="2026-10"]')).toHaveText('1.500');
      await page.locator('.workload-values').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('workload-tree.png') });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(api).toEqual([]);
      expect(errors).toEqual([]);
    },
  );

test('월별 기준 날짜는 Firefox에서도 달 전체로 적용되고 이동한다', { tag: '@scenario-C411' }, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/demo');
  await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
  await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
  await page.getByLabel('인력·공수 단위').selectOption('monthly');
  await page.getByLabel('인력·공수 기간').selectOption('month');
  const anchor = page.locator('.workload-panel .document-source-tools input').first();
  // A native date field also works in Firefox, which treats type=month as plain text.
  await anchor.fill('2027-02-10');
  await expect(anchor).toHaveValue('2027-02-10');
  await expect(page.locator('.workload-period')).toContainText('2027-02-01 ~ 2027-02-28');
  await page.getByRole('button', { name: '다음 월', exact: true }).click();
  await expect(page.locator('.workload-period')).toContainText('2027-03-01 ~ 2027-03-31');
  await page.getByRole('button', { name: '이전 월', exact: true }).click();
  await page.getByLabel('인력·공수 기간').selectOption('quarter');
  await expect(page.locator('.workload-period')).toContainText('2027-01-01 ~ 2027-03-31');
  expect(errors).toEqual([]);
});
