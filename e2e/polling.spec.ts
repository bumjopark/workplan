import { test, expect } from '../tests/scheduleFixtures';

test('조회 실패 시 간격 증가·정상 응답 후 복구·숨긴 페이지 조회 중지', { tag: '@scenario-C270' }, async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    Math.random = () => 0.5;
    const audit = { count: 0, fail: false };
    Object.assign(window, { pollAudit: audit });
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      if (url.pathname === '/api/state' && url.search === '?workspace=schedule-test' && method === 'GET') {
        audit.count++;
        // Resolve injected failures inside the browser's clock. A routed response
        // crosses the test-runner boundary: counting that request does not mean
        // the response has reached load() before the next clock advance.
        if (audit.fail)
          return Promise.resolve(
            new Response(JSON.stringify({ error: '잠시 후 다시 시도' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
      }
      return fetch(input, init);
    };
  });
  const count = () => page.evaluate(() => (window as typeof window & { pollAudit: { count: number } }).pollAudit.count);
  const failures = (fail: boolean) =>
    page.evaluate(value => {
      (window as typeof window & { pollAudit: { fail: boolean } }).pollAudit.fail = value;
    }, fail);
  await page.goto('/workspace/schedule-test');
  await expect(page.locator('.task-row').first()).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  const initial = await count();
  await failures(true);
  // Restart the poll on the visibility path at the paused clock boundary.
  // Freezing before navigation also freezes React's initial rendering in Firefox.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(count).toBe(initial + 1);
  await expect(page.locator('.sync-status')).toContainText('연결');
  await page.clock.runFor(5999);
  expect(await count()).toBe(initial + 1);
  await page.clock.runFor(1);
  await expect.poll(count).toBe(initial + 2);
  await page.clock.runFor(11999);
  expect(await count()).toBe(initial + 2);
  await failures(false);
  await page.clock.runFor(1);
  await expect.poll(count).toBe(initial + 3);
  await expect(page.locator('.sync-status')).toHaveText('저장됨');
  await page.clock.runFor(2999);
  expect(await count()).toBe(initial + 3);
  await page.clock.runFor(1);
  await expect.poll(count).toBe(initial + 4);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const hidden = await count();
  await page.clock.runFor(60000);
  expect(await count()).toBe(hidden);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(count).toBe(hidden + 1);
});

test('편집창이 열려 있어도 받은 버전의 ETag를 기억하고 닫은 뒤 반영한다', async ({ page, request }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  const responses: { status: number; etag: string }[] = [],
    sentTags: (string | undefined)[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/state?workspace=schedule-test') && request.method() === 'GET')
      sentTags.push(request.headers()['if-none-match']);
  });
  page.on('response', response => {
    if (response.url().includes('/api/state?workspace=schedule-test') && response.request().method() === 'GET')
      responses.push({ status: response.status(), etag: response.headers()['etag'] });
  });
  await page.goto('/workspace/schedule-test');
  await expect(page.locator('.task-row').first()).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.getByRole('button', { name: '업무 추가', exact: true }).click();
  await page.getByRole('dialog').getByLabel('업무명').fill('내 입력 유지');
  const before = await (await request.get('/api/state?workspace=schedule-test')).json();
  const task = before.data.tasks[0];
  task.title = '다른 창의 수정';
  expect(
    (
      await request.put('/api/state?workspace=schedule-test', {
        data: { revision: before.revision, data: before.data },
      })
    ).ok(),
  ).toBeTruthy();
  const count = responses.length;
  await page.clock.runFor(3500);
  await expect.poll(() => responses.length).toBe(count + 1);
  expect(responses.at(-1)?.status).toBe(200);
  const updatedTag = responses.at(-1)!.etag;
  expect(updatedTag).toContain(`:${before.revision + 1}:`);
  await page.clock.runFor(3500);
  await expect.poll(() => responses.length).toBe(count + 2);
  expect(sentTags.at(-1)).toBe(updatedTag);
  // WebKit presents a revalidated 304 as cached 200 and cannot fulfill a routed
  // 304. Keep real browser traffic intact, and independently confirm that the
  // exact tag it sent yields an empty 304 from the authoritative server.
  const unchanged = await request.get('/api/state?workspace=schedule-test', {
    headers: { 'If-None-Match': sentTags.at(-1)! },
  });
  expect(unchanged.status()).toBe(304);
  expect(await unchanged.body()).toHaveLength(0);
  await expect(page.getByRole('dialog').getByLabel('업무명')).toHaveValue('내 입력 유지');
  await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click();
  await page.clock.runFor(3500);
  await expect(page.locator(`.task-row[data-task-id="${task.id}"]`)).toContainText('다른 창의 수정');
});
