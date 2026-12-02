import { expect, test } from '../tests/scheduleFixtures';

for (const status of [429, 503]) {
  test(`저장 응답 ${status} 후 입력 유지·재시도로 한 번만 저장`, { tag: '@scenario-C231' }, async ({ page }) => {
    await page.goto('/workspace/schedule-test');
    await expect(page.locator('.task-row').first()).toBeVisible();
    const title = `재시도 검증 ${status} ${Date.now()}`;
    let rejected = false;
    await page.route('**/api/state?workspace=schedule-test', async route => {
      if (!rejected && route.request().method() === 'PUT') {
        rejected = true;
        await route.fulfill({
          status,
          contentType: status === 503 ? 'text/plain' : 'application/json',
          body:
            status === 503
              ? 'Service Unavailable'
              : JSON.stringify({ error: '요청이 많아요. 잠시 후 다시 시도해 주세요.' }),
        });
      } else await route.continue();
    });
    await page.getByRole('button', { name: '업무 추가', exact: true }).click();
    await page.getByRole('dialog').getByLabel('업무명').fill(title);
    const submit = page.getByRole('dialog').getByRole('button', { name: '업무 추가', exact: true });
    await submit.click();
    await expect(submit).toBeEnabled();
    await expect(page.getByRole('dialog').getByLabel('업무명')).toHaveValue(title);
    const before = await (await page.request.get('/api/state?workspace=schedule-test')).json();
    expect(before.data.tasks.filter((task: { title: string }) => task.title === title)).toHaveLength(0);
    await submit.click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const after = await (await page.request.get('/api/state?workspace=schedule-test')).json();
    expect(after.data.tasks.filter((task: { title: string }) => task.title === title)).toHaveLength(1);
    expect(after.revision).toBe(before.revision + 1);
  });
}

test(
  '최초 접속의 일반 텍스트 503은 이해할 수 있는 안내 후 다시 시도 가능',
  { tag: '@scenario-C232' },
  async ({ page }) => {
    let first = true;
    await page.route('**/api/session', async route => {
      if (first) {
        first = false;
        await route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service Unavailable' });
      } else await route.continue();
    });
    await page.goto('/workspace/schedule-test');
    await expect(page.getByRole('alert')).toContainText('다시 시도');
    await page.getByRole('button', { name: '다시 시도', exact: true }).click();
    await expect(page.locator('.task-row').first()).toBeVisible();
  },
);
