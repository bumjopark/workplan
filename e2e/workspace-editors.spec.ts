import { expect, test, type Page } from '@playwright/test';
import { createOwnedWorkspace, editTitle } from '../tests/productHelpers';
import { auditBoard } from '../tests/coreAuditFixtures';

const password = 'Team26!!';
async function setup(owner: Page) {
  const created = await createOwnedWorkspace(owner.request, '함께 편집할 일정표');
  const workspace = created.workspaceId as string,
    path = `/api/workspaces/${workspace}`;
  expect(
    (
      await owner.request.put(`/api/state?workspace=${workspace}`, {
        data: { revision: created.revision, data: auditBoard() },
      })
    ).ok(),
  ).toBeTruthy();
  const { url } = await (await owner.request.post(`${path}/share`, { data: {} })).json();
  await owner.goto(`/workspace/${workspace}`);
  await expect(owner.getByRole('button', { name: '편집 비밀번호 설정', exact: true })).toBeVisible();
  return { workspace, path, url: url as string, token: (url as string).split('/').at(-1)! };
}
async function unlock(page: Page, value = password) {
  await page.getByLabel('워크스페이스 편집 비밀번호', { exact: true }).fill(value);
  await page.getByRole('button', { name: '편집 시작', exact: true }).click();
  await expect(page.getByText('이 브라우저에서 편집 가능', { exact: true })).toBeVisible();
}

for (const width of [1440, 390])
  test(
    `소유자 설정·비회원 비밀번호 편집·새로고침·되돌리기·잠금 ${width}`,
    { tag: '@scenario-C310' },
    async ({ page: owner, browser, baseURL }, info) => {
      test.setTimeout(90000);
      await owner.setViewportSize({ width, height: 900 });
      const { url, path, workspace } = await setup(owner);
      const visitor = await browser.newContext({
        baseURL,
        viewport: { width, height: 900 },
        extraHTTPHeaders: { Origin: baseURL! },
      });
      try {
        const page = await visitor.newPage();
        await page.goto(url);
        await expect(page.getByText('보기만 가능', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: '업무 추가', exact: true })).toHaveCount(0);
        await owner.getByRole('button', { name: '편집 비밀번호 설정', exact: true }).click();
        const dialog = owner.getByRole('dialog', { name: '일정표 공유' });
        await expect(dialog.getByLabel('편집 비밀번호', { exact: true })).toHaveAttribute('minlength', '8');
        await dialog.getByLabel('편집 비밀번호', { exact: true }).fill(password);
        await dialog.getByLabel('편집 비밀번호 확인', { exact: true }).fill('Different!');
        await dialog.getByRole('button', { name: '편집 비밀번호 저장', exact: true }).click();
        await expect(dialog.getByRole('alert')).toContainText('서로 달라요');
        await dialog.getByLabel('편집 비밀번호 확인', { exact: true }).fill(password);
        await dialog.getByRole('button', { name: '편집 비밀번호 저장', exact: true }).click();
        await expect(dialog.getByRole('status')).toContainText('저장했어요');
        await expect(dialog.getByLabel('새 편집 비밀번호', { exact: true })).toHaveValue('');
        await dialog.screenshot({ path: info.outputPath('owner-settings.png') });
        await page.reload();
        await page.getByLabel('워크스페이스 편집 비밀번호').fill('Wrong26!');
        await page.getByRole('button', { name: '편집 시작', exact: true }).click();
        await expect(page.getByRole('alert')).toContainText('맞지 않아요');
        await page.screenshot({ path: info.outputPath('locked.png') });
        await unlock(page);
        expect((await (await page.request.get('/api/session')).json()).user).toBeNull();
        await expect(page.getByRole('button', { name: '공유', exact: true })).toHaveCount(0);
        expect((await page.request.put(`${path}/editor-password`, { data: { password: 'Cannot26!' } })).status()).toBe(
          401,
        );
        const original = auditBoard().tasks[0].title;
        await editTitle(page, '비회원이 수정한 업무');
        await page.getByLabel('내 변경 되돌리기').click();
        await expect(page.locator('.task-details-button').first()).toContainText(original);
        await editTitle(page, '저장 후 재방문 업무');
        await page.reload();
        await expect(page.getByText('이 브라우저에서 편집 가능', { exact: true })).toBeVisible();
        await expect(page.locator('.task-details-button').first()).toContainText('저장 후 재방문 업무');
        await page.screenshot({ path: info.outputPath('editing.png') });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const second = await visitor.newPage();
        await second.goto(url);
        await expect(second.getByText('이 브라우저에서 편집 가능', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: '편집 잠그기', exact: true }).click();
        await expect(page.getByLabel('워크스페이스 편집 비밀번호')).toBeVisible();
        await expect(second.getByText('읽기 전용', { exact: true })).toBeVisible({ timeout: 10000 });
        expect((await (await owner.request.get(`/api/state?workspace=${workspace}`)).json()).data.tasks[0].title).toBe(
          '저장 후 재방문 업무',
        );
        expect((await visitor.cookies()).some(cookie => cookie.name.includes('moa_edit_'))).toBe(false);
      } finally {
        await visitor.close();
      }
    },
  );

test(
  '비밀번호 변경은 열린 입력창의 권한도 회수하고 새 링크·편집 공유 끄기도 즉시 적용',
  { tag: '@scenario-C311' },
  async ({ page: owner, browser, baseURL }, info) => {
    test.setTimeout(90000);
    const { path, url } = await setup(owner);
    await owner.request.put(`${path}/editor-password`, { data: { password } });
    const context = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
    try {
      const guest = await context.newPage();
      await guest.goto(url);
      await unlock(guest);
      await guest.locator('.task-details-button').first().click();
      await guest.getByLabel('업무명').fill('회수 후 저장하면 안 되는 초안');
      await owner.getByRole('button', { name: '편집 비밀번호 설정', exact: true }).click();
      await owner.getByLabel('새 편집 비밀번호', { exact: true }).fill('NewTeam26!');
      await owner.getByLabel('편집 비밀번호 확인', { exact: true }).fill('NewTeam26!');
      owner.once('dialog', dialog => dialog.accept());
      await owner.getByRole('button', { name: '편집 비밀번호 변경', exact: true }).click();
      await expect(owner.getByRole('status')).toContainText('저장했어요');
      await expect(guest.getByText('읽기 전용', { exact: true })).toBeVisible({ timeout: 10000 });
      await expect(guest.getByRole('dialog')).toHaveCount(0);
      await guest.getByLabel('워크스페이스 편집 비밀번호').fill(password);
      await guest.getByRole('button', { name: '편집 시작', exact: true }).click();
      await expect(guest.getByRole('alert')).toContainText('맞지 않아요');
      await unlock(guest, 'NewTeam26!');
      owner.once('dialog', dialog => dialog.accept());
      await owner.getByRole('button', { name: '새 링크 발급' }).click();
      const link = owner.getByLabel('공유 링크', { exact: true });
      await expect(link).not.toHaveValue(url);
      await expect(guest.getByRole('alert')).toContainText('워크스페이스에 접근할 수 없어요', { timeout: 10000 });
      await guest.goto(await link.inputValue());
      await expect(guest.getByText('읽기 전용', { exact: true })).toBeVisible();
      await unlock(guest, 'NewTeam26!');
      owner.once('dialog', dialog => dialog.accept());
      await owner.getByRole('button', { name: '편집 공유 끄기', exact: true }).click();
      await expect(guest.getByText('보기만 가능', { exact: true })).toBeVisible({ timeout: 10000 });
      await expect(guest.getByLabel('워크스페이스 편집 비밀번호')).toHaveCount(0);
      await guest.screenshot({ path: info.outputPath('revoked.png') });
    } finally {
      await context.close();
    }
  },
);

test(
  '두 비회원의 동시 편집은 초안 검토로 합치고 빠른 되돌리기는 상대 변경을 보호',
  { tag: '@scenario-C312' },
  async ({ page: owner, browser, baseURL }, info) => {
    test.setTimeout(90000);
    const { path, url, workspace } = await setup(owner);
    await owner.request.put(`${path}/editor-password`, { data: { password } });
    const contexts = await Promise.all(
      [1, 2].map(() => browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } })),
    );
    try {
      const [a, b] = await Promise.all(contexts.map(context => context.newPage()));
      for (const page of [a, b]) {
        await page.goto(url);
        await unlock(page);
        await page.locator('.task-details-button').first().click();
      }
      await a.getByLabel('업무명').fill('편집자 A의 업무명');
      await b.getByLabel('메모', { exact: true }).fill('편집자 B의 메모');
      await a.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
      await expect(a.getByRole('dialog')).toHaveCount(0);
      await b.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
      await expect(b.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
      expect(
        await b.evaluate(() => Object.keys(sessionStorage).filter(key => /^moa:recovery:[12]:/.test(key))),
      ).toEqual([]);
      await b.reload();
      await b.getByRole('button', { name: '초안 다시 열기' }).click();
      await expect(b.getByLabel('보관된 초안 내용')).toContainText('편집자 B의 메모');
      await b.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
      await b.screenshot({ path: info.outputPath('guest-conflict.png') });
      await b.getByRole('button', { name: '초안 적용', exact: true }).click();
      await expect(b.getByRole('dialog')).toHaveCount(0);
      const state = async () => await (await owner.request.get(`/api/state?workspace=${workspace}`)).json();
      const saved = await state();
      expect(saved.data.tasks[0].title).toBe('편집자 A의 업무명');
      expect(saved.data.tasks[0].notes).toBe('편집자 B의 메모');
      await expect(a.getByLabel('내 변경 되돌리기')).toBeDisabled({ timeout: 10000 });
      await b.getByLabel('내 변경 되돌리기').click();
      await expect.poll(async () => (await state()).data.tasks[0].notes).toBe(auditBoard().tasks[0].notes);
      expect((await state()).data.tasks[0].title).toBe('편집자 A의 업무명');
    } finally {
      await Promise.all(contexts.map(context => context.close()));
    }
  },
);

test(
  '드래그 중 편집 권한 회수는 미리보기를 취소하고 저장을 막음',
  { tag: '@scenario-C313' },
  async ({ page: owner, browser, baseURL }, info) => {
    const { path, url, workspace } = await setup(owner);
    await owner.request.put(`${path}/editor-password`, { data: { password } });
    const context = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
    try {
      const guest = await context.newPage();
      await guest.goto(url);
      await unlock(guest);
      const before = await (await owner.request.get(`/api/state?workspace=${workspace}`)).json();
      await guest
        .locator('.task-row[data-task-id="demo-4"]')
        .getByRole('button', { name: /일정으로 이동$/ })
        .click();
      const bar = guest.locator('.task-bar[data-task-id="demo-4"][data-people="backend"]').first();
      await bar.scrollIntoViewIfNeeded();
      const box = (await bar.boundingBox())!;
      await guest.mouse.move(box.x + 30, box.y + box.height / 2);
      await guest.mouse.down();
      await guest.mouse.move(box.x - 12, box.y + box.height / 2, { steps: 8 });
      await expect(guest.locator('.drag-instruction')).toBeVisible();
      expect((await owner.request.delete(`${path}/editor-password`, { data: {} })).ok()).toBeTruthy();
      await expect(guest.getByText('읽기 전용', { exact: true })).toBeVisible({ timeout: 10000 });
      await expect(guest.locator('.drag-instruction')).toHaveCount(0);
      await guest.mouse.up();
      await guest.screenshot({ path: info.outputPath('revoked-during-drag.png') });
      const after = await (await owner.request.get(`/api/state?workspace=${workspace}`)).json();
      expect(after.revision).toBe(before.revision);
      expect(after.data).toEqual(before.data);
    } finally {
      await context.close();
    }
  },
);

for (const width of [1440, 390])
  test(
    `동일 메모 충돌 비교·새로고침 복구·수동 병합·권한 회수 정리 ${width}`,
    { tag: '@scenario-C314' },
    async ({ page: owner, browser, baseURL }, info) => {
      test.setTimeout(90000);
      const { path, url, workspace } = await setup(owner);
      await owner.request.put(`${path}/editor-password`, { data: { password } });
      const contexts = await Promise.all(
        [1, 2].map(() =>
          browser.newContext({ baseURL, viewport: { width, height: 900 }, extraHTTPHeaders: { Origin: baseURL! } }),
        ),
      );
      try {
        const [a, b] = await Promise.all(contexts.map(context => context.newPage()));
        for (const page of [a, b]) {
          await page.goto(url);
          await unlock(page);
          await page.locator('.task-details-button').first().click();
        }
        await a.getByLabel('메모', { exact: true }).fill('먼저 저장한 메모');
        await b.getByLabel('메모', { exact: true }).fill('내가 보관할 메모');
        await a.getByRole('button', { name: '변경 사항 저장' }).click();
        await expect(a.getByRole('dialog')).toHaveCount(0);
        await b.getByRole('button', { name: '변경 사항 저장' }).click();
        await expect(b.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
        await b.reload();
        await b.getByRole('button', { name: '초안 다시 열기' }).click();
        await expect(b.getByLabel('보관된 초안 내용')).toContainText('내가 보관할 메모');
        await expect(b.getByLabel('최신 메모', { exact: true })).toHaveValue('먼저 저장한 메모');
        await b.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
        await expect(b.getByRole('dialog')).toContainText('메모 항목에 다른 사람의 변경');
        await b.getByRole('button', { name: '최신 일정 보기' }).click();
        await b.locator('.task-details-button').first().click();
        await expect(b.getByRole('dialog')).toContainText('먼저 저장한 메모');
        await expect(b.getByRole('button', { name: '변경 사항 저장' })).toHaveCount(0);
        await b.getByRole('button', { name: '닫기', exact: true }).last().click();
        await b.getByRole('button', { name: '초안 다시 열기' }).click();
        await b.getByLabel('합칠 메모', { exact: true }).fill('먼저 저장한 메모\n내가 보관할 메모');
        await b.getByRole('button', { name: '합친 내용으로 초안 갱신' }).click();
        await b.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
        await b.screenshot({ path: info.outputPath('merged-comparison.png') });
        await b.getByRole('button', { name: '초안 적용', exact: true }).click();
        await expect(b.getByRole('dialog')).toHaveCount(0);
        await b.reload();
        await expect(b.locator('.recovery-banner')).toHaveCount(0);
        const state = await (await owner.request.get(`/api/state?workspace=${workspace}`)).json();
        expect(state.data.tasks[0].notes).toBe('먼저 저장한 메모\n내가 보관할 메모');
        await b.locator('.task-details-button').first().click();
        await b.getByLabel('메모', { exact: true }).fill('권한 해제 시 삭제할 초안');
        state.data.tasks[0].notes = '다음 변경';
        await owner.request.put(`/api/state?workspace=${workspace}`, {
          data: { revision: state.revision, data: state.data },
        });
        await b.getByRole('button', { name: '변경 사항 저장' }).click();
        await expect(b.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
        const keys = () => b.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('moa:shared-draft:')));
        expect(await keys()).toHaveLength(1);
        await owner.request.put(`${path}/editor-password`, { data: { password: 'Changed26!' } });
        await expect(b.getByText('읽기 전용', { exact: true })).toBeVisible({ timeout: 10000 });
        await expect(b.locator('.access-notice')).toContainText('정리했어요');
        expect(await keys()).toEqual([]);
        await unlock(b, 'Changed26!');
        await expect(b.locator('.recovery-banner')).toHaveCount(0);
      } finally {
        await Promise.all(contexts.map(context => context.close()));
      }
    },
  );

for (const reason of ['expired', 'new-session'] as const)
  test(
    `공유 초안은 만료되거나 편집 세션이 바뀌면 복구하지 않음 ${reason}`,
    { tag: '@scenario-C315' },
    async ({ page: owner, browser, baseURL }) => {
      const { path, url, workspace } = await setup(owner);
      await owner.request.put(`${path}/editor-password`, { data: { password } });
      const context = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
      try {
        const guest = await context.newPage();
        await guest.goto(url);
        await unlock(guest);
        await guest.locator('.task-details-button').first().click();
        await guest.getByLabel('메모', { exact: true }).fill('이전 세션의 비공개 초안');
        const state = await (await owner.request.get(`/api/state?workspace=${workspace}`)).json();
        state.data.tasks[0].notes = '최신 메모';
        await owner.request.put(`/api/state?workspace=${workspace}`, {
          data: { revision: state.revision, data: state.data },
        });
        await guest.getByRole('button', { name: '변경 사항 저장' }).click();
        await expect(guest.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
        if (reason === 'expired')
          await guest.evaluate(() => {
            const key = Object.keys(sessionStorage).find(k => k.startsWith('moa:shared-draft:'))!;
            const draft = JSON.parse(sessionStorage.getItem(key)!);
            draft.expires = Date.now() - 1;
            sessionStorage.setItem(key, JSON.stringify(draft));
          });
        else {
          await guest.request.delete(`${path}/editor-session`, { data: {} });
          await guest.request.post(`${path}/editor-session?share=${url.split('/').at(-1)}`, { data: { password } });
        }
        await guest.reload();
        await expect(guest.getByText('이 브라우저에서 편집 가능', { exact: true })).toBeVisible();
        await expect(guest.locator('.recovery-banner')).toHaveCount(0);
        expect(
          await guest.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('moa:shared-draft:'))),
        ).toEqual([]);
      } finally {
        await context.close();
      }
    },
  );
