import { expect, test } from '@playwright/test';

test(
  '인력·공수 아래쪽 투입률 오류는 저장 버튼 옆에서 바로 읽을 수 있다',
  { tag: '@scenario-C227' },
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/demo');
    await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
    await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
    const rate = page.getByLabel('방향 정리 디자인 투입률', { exact: true });
    await rate.fill('101');
    await page.getByRole('button', { name: '투입량 저장', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('투입률');
    await expect(page.getByRole('alert')).toBeInViewport();
    await rate.fill('75');
    await page.getByRole('button', { name: '투입량 저장', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(rate).toHaveValue('75');
  },
);
