import { expect, test } from '@playwright/test';

test('설치자가 로그인해 공간을 만들고 다시 열거나 이름으로 삭제한다', async ({ page }) => {
  const name = '설치 확인 ' + Date.now();
  await page.goto('/');
  await page.getByLabel('소유자 비밀번호').fill('incorrect-owner-password');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('비밀번호');
  await page.getByLabel('소유자 비밀번호').fill('selfhost-test-password');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('heading', { name: '내 워크스페이스' })).toBeVisible();
  await page.getByRole('button', { name: '워크스페이스 추가' }).click();
  await page.getByLabel('워크스페이스 이름').fill(name);
  await page.getByRole('button', { name: '워크스페이스 만들기' }).click();
  await expect(page).toHaveURL(/\/workspace\/[^/]+$/);
  const workspaceUrl = page.url();
  for (const label of ['일정', 'WBS', '인력·공수']) {
    const tab = page.getByRole('tab', { name: label, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await page.goto('/app');
  await page.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByLabel('소유자 비밀번호')).toBeVisible();
  await page.goto(workspaceUrl);
  await page.getByLabel('소유자 비밀번호').fill('selfhost-test-password');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('tab', { name: '일정', exact: true })).toBeVisible();
  await page.goto('/app');
  const card = page.getByRole('article', { name, exact: true });
  await card.getByRole('button', { name: '워크스페이스 삭제' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('삭제할 공간 이름').fill(name);
  await dialog.getByRole('button', { name: '영구 삭제', exact: true }).click();
  await expect(card).toHaveCount(0);
});

test('관리자·가입·결제 화면이 설치에 등록되지 않는다', async ({ request }) => {
  for (const path of ['/admin', '/signup', '/account', '/api/admin/users', '/api/auth/code'])
    expect((await request.get(path)).status()).toBe(404);
  expect((await request.get('/api/workspaces')).status()).toBe(401);
});
