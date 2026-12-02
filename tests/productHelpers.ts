import { expect, type APIRequestContext, type Page } from '@playwright/test';
export async function loginOwner(request: APIRequestContext) {
  expect((await request.post('/api/auth/login', { data: { password: 'selfhost-test-password' } })).status()).toBe(200);
}
export async function createOwnedWorkspace(request: APIRequestContext, name: string) {
  await loginOwner(request);
  const created = await request.post('/api/workspaces', { data: { name, startDate: '2026-09-07' } });
  expect(created.status()).toBe(201);
  return created.json();
}

export async function dragHeader(page: Page, start: string, end: string, release = true) {
  const point = async (date: string) => {
    const button = page.locator(`.days button[data-date="${date}"]`);
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const a = await point(start);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  const b = await point(end);
  await page.mouse.move(b.x, b.y, { steps: 10 });
  if (release) await page.mouse.up();
}
export async function bulkInput(page: Page, text = '입력한 업무 A\n입력한 업무 B\n입력한 업무 C') {
  await page.getByRole('button', { name: '업무 추가', exact: true }).click();
  await page.getByRole('button', { name: '여러 개 붙여넣기' }).click();
  await page.getByLabel('업무 목록 (한 줄에 하나)').fill(text);
}
export async function editTitle(page: Page, title: string) {
  await page.locator('.task-details-button').first().click();
  await page.getByLabel('업무명').fill(title);
  await page.getByRole('button', { name: '변경 사항 저장' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
export const position = (page: Page) =>
  page.locator('.timeline').evaluate(e => ({ left: e.scrollLeft, top: e.scrollTop }));

export async function selectAdjustmentPeople(page: Page, ids: string[]) {
  const names: Record<string, string> = { a: '김하늘', b: '이도윤', c: '최지우' };
  const group = page.getByRole('group', { name: '조정할 담당자', exact: true });
  for (const [id, name] of Object.entries(names))
    await group.getByRole('checkbox', { name: `${name} 일정 조정`, exact: true }).setChecked(ids.includes(id));
}
// WBS documents made before stage 2a live in the collapsed legacy area under the WBS table.
export async function openWbsDocuments(page: Page) {
  await page.getByRole('tab', { name: 'WBS', exact: true }).click();
  const area = page.locator('.legacy-documents');
  await area.waitFor();
  if ((await area.getAttribute('open')) === null) await area.locator('> summary').click();
}
// Opens a project tab; for WBS it also opens the legacy documents under the table.
export async function openEffortDocuments(page: Page) {
  await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
  const legacy = page.locator('.legacy-documents');
  if ((await legacy.getAttribute('open')) === null) await legacy.locator('summary').click();
  await expect(legacy).toHaveAttribute('open', '');
}

export async function openProjectTab(page: Page, name: string) {
  if (name === '공수계획') return openEffortDocuments(page);
  if (name === 'WBS') await openWbsDocuments(page);
  else await page.getByRole('tab', { name, exact: true }).click();
}
