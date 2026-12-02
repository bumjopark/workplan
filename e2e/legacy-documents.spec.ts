import { test, expect } from '@playwright/test';
import { legacyOwner, legacyData, seedLegacy, openLegacy } from '../tests/legacyDocuments';
import { createOwnedWorkspace } from '../tests/productHelpers';
import ExcelJS from 'exceljs';

const button = (page: import('@playwright/test').Page, name: string) => page.getByRole('button', { name, exact: true });
const read = async (page: import('@playwright/test').Page, path: string) => (await page.request.get(path)).json();
for (const kind of ['wbs', 'effort'] as const)
  test(
    `이전 ${kind} 초안·확정본은 조회·상세·엑셀만 제공하고 편집은 없다`,
    { tag: '@scenario-C453' },
    async ({ page }, info) => {
      const { base, document } = await legacyOwner(page, kind);
      for (const final of [false, true]) {
        if (final) {
          await button(page, '확정본 저장').click();
          await expect(page.locator('.document-badge')).toContainText('확정본');
        }
        const panel = page.locator('.documents-panel');
        await expect(panel.getByRole('textbox').filter({ visible: true })).toHaveCount(0);
        await expect(panel.getByRole('spinbutton')).toHaveCount(0);
        for (const name of [
          '빈 문서 만들기',
          '운영 일정에서 새 초안 만들기',
          '새 초안으로 복제',
          '이 WBS로 공수 초안 만들기',
          '문서 저장',
          '문서 되돌리기',
          '항목 추가',
          '선택한 행 합치기',
        ])
          await expect(button(page, name)).toHaveCount(0);
        if (kind === 'wbs') {
          await button(page, '협의된 업무 A 범위와 완료 기준').click();
          await expect(page.getByRole('dialog')).toContainText('필수 검사 통과');
          await button(page, '표로 돌아가기').click();
        }
        const download = page.waitForEvent('download');
        await button(page, '엑셀 다운로드').click();
        const file = info.outputPath(`${kind}-${final}.xlsx`);
        await (await download).saveAs(file);
        const book = new ExcelJS.Workbook();
        await book.xlsx.readFile(file);
        expect(JSON.stringify(book.model)).toContain(kind === 'wbs' ? '검증 산출물' : '0.375');
        expect(await read(page, `${base}/${document.id}`)).toEqual(document);
      }
    },
  );
test(
  '초안을 화면에서 확정하면 내용 바이트와 원본 revision 3을 보존한다',
  { tag: '@scenario-C454' },
  async ({ page }) => {
    const { base, document } = await legacyOwner(page);
    const before = await (await page.request.get(`${base}/${document.id}`)).text();
    await button(page, '확정본 저장').dblclick();
    await expect(page.locator('.document-badge')).toContainText('확정본');
    const docs = await read(page, base);
    expect(docs).toHaveLength(2);
    const final = await read(page, `${base}/${docs.find((d: { status: string }) => d.status === 'final').id}`);
    expect(JSON.stringify(final.data)).toBe(JSON.stringify(document.data));
    expect(await (await page.request.get(`${base}/${document.id}`)).text()).toBe(before);
  },
);
test(
  '문서 선택·미리보기·일정 반영은 문서를 고치지 않고 지정한 업무만 바꾼다',
  { tag: '@scenario-C455' },
  async ({ page }) => {
    const { base, workspace, document, state } = await legacyOwner(page);
    await page.getByLabel('협의된 업무 A 선택', { exact: true }).check();
    await page.getByLabel('목표 시작일과 근무일도 배정에 반영').check();
    await button(page, '운영 일정 반영 미리보기').click();
    await expect(page.getByRole('dialog')).toContainText('2026-10-07 ~ 2026-10-14');
    await button(page, '확인한 변경 반영').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const after = await read(page, `/api/state?workspace=${workspace}`);
    expect(after.revision).toBe(state.revision + 1);
    expect(after.schedule.A.dates).toEqual(['2026-10-07', '2026-10-08', '2026-10-12', '2026-10-13', '2026-10-14']);
    expect(after.data.tasks[0]).toMatchObject({
      title: '협의된 업무 A',
      owner: '제품 책임',
      deliverable: '검증 결과',
      acceptance: '필수 검사 통과',
    });
    expect(await read(page, `${base}/${document.id}`)).toEqual(document);
    // Reload the persisted JSONB representation; its key order may differ from the write response.
    await page.reload();
    await openLegacy(page, 'wbs', document.data.title);
    await page.getByLabel('협의된 업무 A 선택', { exact: true }).check();
    await page.getByLabel('목표 시작일과 근무일도 배정에 반영').check();
    await button(page, '운영 일정 반영 미리보기').click();
    await expect(button(page, '확인한 변경 반영')).toBeDisabled();
    await expect(page.getByRole('dialog')).toContainText('0개 업무의 변경');
    expect(await read(page, `/api/state?workspace=${workspace}`)).toEqual(after);
  },
);
test('비교는 문서·현재 값을 나란히 읽고 초안에 쓰는 선택칸이 없다', { tag: '@scenario-C456' }, async ({ page }) => {
  const { base, document } = await legacyOwner(page);
  await button(page, '현재 운영 자료와 비교').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('문서: 협의된 업무 A');
  await expect(dialog).toContainText('현재 운영: 업무 A');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(button(page, '선택한 값만 초안에 반영')).toHaveCount(0);
  expect(await read(page, `${base}/${document.id}`)).toEqual(document);
});
test('소유자의 빈 이전 문서는 지연 조회 후 기준선을 안내한다', { tag: '@scenario-C457' }, async ({ page }) => {
  const initial = await createOwnedWorkspace(page.request, '빈 문서');
  let requests = 0;
  page.on('request', r => {
    if (r.url().includes('/documents')) requests++;
  });
  await page.goto(`/workspace/${initial.workspaceId}`);
  for (const kind of ['wbs', 'effort'] as const) {
    const before = requests;
    await page.getByRole('tab', { name: kind === 'wbs' ? 'WBS' : '인력·공수', exact: true }).click();
    await expect(page.locator('.legacy-documents')).not.toHaveAttribute('open', '');
    expect(requests).toBe(before);
    await page.locator('.legacy-documents > summary').click();
    await expect(page.locator('.documents-panel .document-empty')).toContainText('예전에 만든 문서가 없어요');
    await expect(page.locator('.documents-panel .document-empty')).toContainText('기준선');
  }
});
test(
  '체험의 세 탭은 이전 문서 없이 기준선을 유지하며 API를 호출하지 않는다',
  { tag: '@scenario-C458' },
  async ({ page }) => {
    const requests: string[] = [];
    page.on('request', r => {
      if (new URL(r.url()).pathname.startsWith('/api/')) requests.push(r.url());
    });
    await page.goto('/demo');
    await button(page, '튜토리얼 건너뛰기').click();
    for (const name of ['WBS', '인력·공수']) {
      await page.getByRole('tab', { name, exact: true }).click();
      await expect(page.locator('.legacy-documents')).toHaveCount(0);
    }
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await page.locator('.baseline-disclosure > summary').click();
    await page.getByLabel('기준선 이름', { exact: true }).pressSequentially('체험 보관');
    await button(page, '기준선 저장').click();
    await expect(page.locator('.baseline-panel > h2')).toHaveText('체험 보관');
    expect(requests).toEqual([]);
  },
);
for (const action of ['finalize', 'share', 'revoke', 'delete', 'apply'] as const)
  for (const failure of ['503', 'network'] as const)
    test(
      `${action}의 ${failure} 실패는 원본을 보존하고 재시도한다`,
      {
        tag: `@scenario-${{ finalize: 'C459', share: 'C460', revoke: 'C461', delete: 'C462', apply: 'C463' }[action]}`,
      },
      async ({ page }) => {
        const { workspace, base, document } = await legacyOwner(page);
        if (action === 'share' || action === 'revoke') {
          await button(page, '확정본 저장').click();
          await expect(page.locator('.document-badge')).toContainText('확정본');
        }
        if (action === 'revoke') {
          await button(page, '확정본 공유 링크 만들기').click();
          await expect(page.getByLabel('확정본 공유 주소')).toBeVisible();
        }
        if (action === 'apply') {
          await page.getByLabel('협의된 업무 A 선택', { exact: true }).check();
          await button(page, '운영 일정 반영 미리보기').click();
        }
        const before = await read(page, base),
          board = await read(page, `/api/state?workspace=${workspace}`);
        const pattern = action === 'apply' ? '**/api/state?*' : '**/documents/**';
        await page.route(pattern, route =>
          route.request().method() === 'GET'
            ? route.continue()
            : failure === 'network'
              ? route.abort('failed')
              : route.fulfill({ status: 503, json: { error: '일시 오류, 다시 시도해 주세요.' } }),
        );
        const name = {
          finalize: '확정본 저장',
          share: '확정본 공유 링크 만들기',
          revoke: '공유 폐기',
          delete: '문서 삭제',
          apply: '확인한 변경 반영',
        }[action];
        if (action === 'delete') page.once('dialog', d => d.accept());
        await button(page, name).click();
        await expect(page.locator('.documents-panel [role=alert]')).toBeVisible();
        expect(await read(page, base)).toEqual(before);
        expect(await read(page, `/api/state?workspace=${workspace}`)).toEqual(board);
        await page.unroute(pattern);
        if (action === 'delete') page.once('dialog', d => d.accept());
        await button(page, name).click();
        if (action === 'finalize') await expect(page.locator('.document-badge')).toContainText('확정본');
        if (action === 'share') await expect(page.getByLabel('확정본 공유 주소')).toBeVisible();
        if (action === 'revoke') await expect(button(page, '확정본 공유 링크 만들기')).toBeVisible();
        if (action === 'delete') await expect(page.locator('.documents-panel .document-empty')).toBeVisible();
        if (action === 'apply') await expect(page.getByRole('dialog')).toHaveCount(0);
        if (action !== 'delete') expect(await read(page, `${base}/${document.id}`)).toEqual(document);
      },
    );
test(
  'F의 기존 공개 링크는 열리고 끊기·재발급·삭제가 적용된다',
  { tag: '@scenario-C464' },
  async ({ page, browser, baseURL }) => {
    const initial = await createOwnedWorkspace(page.request, '기존 공유');
    const workspace = initial.workspaceId;
    const final = await seedLegacy(
      page.request,
      workspace,
      { ...legacyData(), title: 'F 기존 확정본' },
      { status: 'final', shareToken: crypto.randomUUID() },
    );
    const context = await browser.newContext({ baseURL });
    try {
      const viewer = await context.newPage();
      await viewer.goto(final.shareUrl!);
      await expect(viewer.locator('.document-table')).toContainText('협의된 업무 A');
      await page.goto(`/workspace/${workspace}`);
      await openLegacy(page, 'wbs', final.data.title);
      await button(page, '공유 폐기').click();
      await expect(button(page, '확정본 공유 링크 만들기')).toBeVisible();
      await viewer.reload();
      await expect(viewer.getByRole('alert')).toBeVisible();
      await button(page, '확정본 공유 링크 만들기').click();
      const url = await page.getByLabel('확정본 공유 주소').inputValue();
      expect(new URL(url).pathname).not.toBe(final.shareUrl);
      await viewer.goto(url);
      await expect(viewer.locator('.document-table')).toBeVisible();
      page.once('dialog', d => d.accept());
      await button(page, '문서 삭제').click();
      await expect(page.locator('.documents-panel .document-empty')).toBeVisible();
      await viewer.reload();
      await expect(viewer.getByRole('alert')).toBeVisible();
    } finally {
      await context.close();
    }
  },
);
for (const failure of ['503', 'network'] as const)
  for (const endpoint of ['list', 'document'] as const)
    test(`${endpoint} 조회 ${failure} 후 재시도로 이전 문서를 읽는다`, { tag: '@scenario-C465' }, async ({ page }) => {
      const { workspace, document } = await legacyOwner(page);
      await page.reload();
      const pattern =
        endpoint === 'list'
          ? `**/workspaces/${workspace}/documents`
          : `**/workspaces/${workspace}/documents/${document.id}`;
      await page.route(pattern, r =>
        failure === 'network' ? r.abort('failed') : r.fulfill({ status: 503, json: { error: '목록 조회 실패' } }),
      );
      await page.getByRole('tab', { name: 'WBS', exact: true }).click();
      await page.locator('.legacy-documents > summary').click();
      if (endpoint === 'document') await page.locator('.document-list button').first().click();
      await expect(page.locator('.documents-panel [role=alert]')).toBeVisible();
      await page.unroute(pattern);
      if (endpoint === 'list') await button(page, '목록 새로고침').click();
      await page.locator('.document-list button').first().click();
      await expect(page.locator('.document-title h3')).toHaveText(document.data.title);
    });
for (const failure of ['503', 'network'] as const)
  for (const action of ['finalize', 'delete'] as const)
    test(
      `${action} 후 목록 ${failure} 실패는 완료 여부를 숨기지 않는다`,
      { tag: '@scenario-C466' },
      async ({ page }) => {
        const { base } = await legacyOwner(page);
        await page.route(`**${base}`, r =>
          failure === 'network' ? r.abort('failed') : r.fulfill({ status: 503, json: { error: '목록 오류' } }),
        );
        if (action === 'delete') page.once('dialog', d => d.accept());
        await button(page, action === 'finalize' ? '확정본 저장' : '문서 삭제').click();
        if (action === 'finalize') await expect(page.locator('.document-badge')).toContainText('확정본');
        await expect(page.locator('.document-list button')).toHaveCount(action === 'finalize' ? 2 : 0);
        await expect(page.locator('.documents-panel [role=status]')).toContainText(
          action === 'finalize' ? '확정본을 보관' : '삭제',
        );
        await expect(page.locator('.documents-panel [role=alert]')).toContainText('문서 변경은 반영');
        expect(await read(page, base)).toHaveLength(action === 'finalize' ? 2 : 0);
        await page.unroute(`**${base}`);
        await button(page, '목록 새로고침').click();
        await expect(page.locator('.documents-panel [role=alert]')).toHaveCount(0);
      },
    );
for (const kind of ['wbs', 'effort'] as const)
  for (const action of ['finalize', 'share'] as const)
    test(
      `${kind} ${action} 응답 유실 뒤 재시도는 확정본·공유 토큰을 중복 생성하지 않는다`,
      { tag: '@scenario-C467' },
      async ({ page }) => {
        const { base, document } = await legacyOwner(page, kind);
        if (action === 'share') {
          await button(page, '확정본 저장').click();
          await expect(page.locator('.document-badge')).toContainText('확정본');
        }
        let lost = false;
        await page.route(`**/documents/*/${action}`, async r => {
          if (lost) return r.continue();
          lost = true;
          const response = await r.fetch();
          expect(response.ok()).toBe(true);
          await r.abort('failed');
        });
        const name = action === 'finalize' ? '확정본 저장' : '확정본 공유 링크 만들기';
        await button(page, name).click();
        await expect(page.locator('.documents-panel [role=alert]')).toBeVisible();
        const committed = await read(page, base);
        expect(committed).toHaveLength(2);
        const finalId = committed.find((d: { status: string }) => d.status === 'final').id;
        const saved = await read(page, `${base}/${finalId}`);
        await button(page, name).click();
        await expect(page.locator('.documents-panel [role=alert]')).toHaveCount(0);
        await expect(page.locator('.document-badge')).toContainText('확정본');
        if (action === 'share')
          await expect(page.getByLabel('확정본 공유 주소')).toHaveValue(new RegExp(saved.shareUrl + '$'));
        expect(await read(page, base)).toEqual(committed);
        expect(await read(page, `${base}/${finalId}`)).toEqual(saved);
        expect(await read(page, `${base}/${document.id}`)).toEqual(document);
      },
    );
test('읽기 전용 문서의 접힘·탭 이동은 문서·행 선택을 훼손하지 않는다', { tag: '@scenario-C468' }, async ({ page }) => {
  const { base, document } = await legacyOwner(page);
  await page.getByLabel('협의된 업무 A 선택', { exact: true }).check();
  await page.locator('.legacy-documents > summary').click();
  await page.locator('.legacy-documents > summary').click();
  await expect(page.getByLabel('협의된 업무 A 선택', { exact: true })).toBeChecked();
  await page.getByRole('tab', { name: '일정', exact: true }).click();
  await openLegacy(page, 'wbs', document.data.title);
  await button(page, '현재 운영 자료와 비교').click();
  await expect(page.getByRole('tab', { name: '일정', exact: true })).toBeDisabled();
  await expect(page.locator('.project-tabs')).toContainText('열린 비교·미리보기를 닫은 뒤 이동하세요.');
  await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click();
  await expect(page.getByRole('tab', { name: '일정', exact: true })).toBeEnabled();
  expect(await read(page, `${base}/${document.id}`)).toEqual(document);
});
for (const width of [390, 1440])
  test(
    `긴 이름과 36개월 이전 공수는 읽기·스크롤·엑셀 값을 보존한다 ${width}`,
    { tag: '@scenario-C469' },
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      const initial = await createOwnedWorkspace(page.request, '긴 이전 문서');
      const data = legacyData('effort');
      data.months = Array.from(
        { length: 36 },
        (_, i) => `${2026 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
      );
      data.rows[0].title = '고객 제출용 긴 담당 역할 이름 '.repeat(5);
      data.rows[0].values = { '2026-01': 0, '2028-12': 133 };
      const document = await seedLegacy(page.request, initial.workspaceId, data);
      await page.goto(`/workspace/${initial.workspaceId}`);
      await openLegacy(page, 'effort', data.title);
      await expect(page.locator('.effort-table tbody')).toContainText('0.133');
      await expect(page.locator('.effort-table tbody')).toContainText('미정 34칸 제외');
      const table = page.locator('.documents-panel .document-table-scroll');
      await table.scrollIntoViewIfNeeded();
      await table.evaluate(e => (e.scrollLeft = e.scrollWidth));
      await expect(page.locator('.effort-table tbody .document-number-cell').last()).toBeInViewport();
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
      await page.screenshot({ path: info.outputPath('legacy-readonly.png') });
      const pending = page.waitForEvent('download');
      await button(page, '엑셀 다운로드').click();
      const file = info.outputPath('old.xlsx');
      await (await pending).saveAs(file);
      const book = new ExcelJS.Workbook();
      await book.xlsx.readFile(file);
      expect(JSON.stringify(book.model)).toContain('0.133');
      expect(await read(page, `/api/workspaces/${initial.workspaceId}/documents/${document.id}`)).toEqual(document);
    },
  );
test(
  '반영 미리보기 뒤 다른 창이 일정을 바꾸면 덮어쓰지 않고 문서도 그대로다',
  { tag: '@scenario-C470' },
  async ({ page }) => {
    const { workspace, base, document } = await legacyOwner(page);
    await page.getByLabel('협의된 업무 A 선택', { exact: true }).check();
    await button(page, '운영 일정 반영 미리보기').click();
    const state = await read(page, `/api/state?workspace=${workspace}`);
    state.data.tasks[0].title = '다른 창의 업무';
    expect(
      (
        await page.request.put(`/api/state?workspace=${workspace}`, {
          data: { revision: state.revision, data: state.data },
        })
      ).ok(),
    ).toBeTruthy();
    await button(page, '확인한 변경 반영').click();
    await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
    expect((await read(page, `/api/state?workspace=${workspace}`)).data.tasks[0].title).toBe('다른 창의 업무');
    expect(await read(page, `${base}/${document.id}`)).toEqual(document);
  },
);
test(
  '미배정 하위 추가와 상위·합친 행 거절은 문서 값을 그대로 사용한다',
  { tag: '@scenario-C471' },
  async ({ page }) => {
    const { workspace, base, document } = await legacyOwner(page);
    await page.getByLabel('출시 범위 선택', { exact: true }).check();
    await button(page, '운영 일정 반영 미리보기').click();
    await expect(page.locator('.documents-panel [role=alert]')).toContainText('하위 업무');
    await page.getByLabel('출시 범위 선택', { exact: true }).uncheck();
    await page.getByLabel('추가 검토 선택', { exact: true }).check();
    await button(page, '운영 일정 반영 미리보기').click();
    await expect(page.getByRole('dialog')).toContainText('새 업무 → 미배정');
    await button(page, '확인한 변경 반영').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const state = await read(page, `/api/state?workspace=${workspace}`);
    expect(state.data.tasks.find((t: { id: string }) => t.id === 'imported-b')).toMatchObject({
      assigneeIds: [],
      duration: null,
      notes: '보관 메모',
    });
    expect(state.schedule['imported-b']).toBeUndefined();
    expect(await read(page, `${base}/${document.id}`)).toEqual(document);
  },
);

test(
  '이전 문서 만들기 거절과 응답 유실 재시도는 문서 바이트를 바꾸지 않는다',
  { tag: '@scenario-C449' },
  async ({ page }) => {
    const { base, document } = await legacyOwner(page);
    const before = await read(page, base);
    for (const kind of ['wbs', 'effort'] as const) {
      const result = await page.request.post(base, { data: { id: crypto.randomUUID(), data: legacyData(kind) } });
      expect(result.status()).toBe(400);
      expect(await result.text()).toContain('기준선');
    }
    const retry = await page.request.post(base, { data: { id: document.id, data: document.data } });
    expect(retry.status()).toBe(201);
    expect(await retry.json()).toEqual(document);
    expect(await read(page, base)).toEqual(before);
  },
);
test('revision 3의 D·E는 저장과 되돌리기를 거절하고 값 그대로 읽힌다', { tag: '@scenario-C450' }, async ({ page }) => {
  const { base, workspace, document } = await legacyOwner(page);
  const effort = await seedLegacy(page.request, workspace, legacyData('effort'));
  for (const doc of [document, effort]) {
    for (const suffix of ['', '/undo']) {
      const response = await page.request.fetch(`${base}/${doc.id}${suffix}`, {
        method: suffix ? 'POST' : 'PUT',
        data: { revision: 3, ...(suffix ? {} : { data: { ...doc.data, title: '거절할 이름' } }) },
      });
      expect(response.status()).toBe(409);
    }
    expect(await read(page, `${base}/${doc.id}`)).toEqual(doc);
  }
});
test('확정 API의 응답 유실 재시도는 같은 확정본 ID를 재사용한다', { tag: '@scenario-C451' }, async ({ page }) => {
  const { base, document } = await legacyOwner(page);
  const id = crypto.randomUUID();
  const a = await page.request.post(`${base}/${document.id}/finalize`, { data: { revision: 3, id } });
  const b = await page.request.post(`${base}/${document.id}/finalize`, { data: { revision: 3, id } });
  expect(a.status()).toBe(201);
  expect(b.status()).toBe(201);
  expect(await b.json()).toEqual(await a.json());
  expect((await a.json()).data).toEqual(document.data);
  expect(await read(page, `${base}/${document.id}`)).toEqual(document);
});
test(
  '검사용 문서 추가는 조회자와 일정 편집자에게도 소유자 권한을 요구한다',
  { tag: '@scenario-C452' },
  async ({ page, browser, baseURL }) => {
    const { workspace, base } = await legacyOwner(page);
    const before = await read(page, base);
    const context = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
    try {
      const body = { workspace, data: legacyData() };
      expect((await context.request.post('/__test/documents', { data: body })).status()).toBe(404);
      const path = `/api/workspaces/${workspace}`;
      const shared = await page.request.post(`${path}/share`, { data: {} });
      expect(shared.ok()).toBe(true);
      const token = (await shared.json()).url.split('/').at(-1);
      const password = 'ReviewTeam26!';
      expect((await page.request.put(`${path}/editor-password`, { data: { password } })).ok()).toBe(true);
      expect((await context.request.post(`${path}/editor-session?share=${token}`, { data: { password } })).ok()).toBe(
        true,
      );
      const state = await context.request.get('/api/state', { params: { workspace, share: token } });
      expect((await state.json()).access).toMatchObject({ canEdit: true, isOwner: false });
      expect((await context.request.post('/__test/documents', { data: body })).status()).toBe(404);
      expect(await read(page, base)).toEqual(before);
    } finally {
      await context.close();
    }
  },
);

for (const action of ['finalize', 'share', 'revoke', 'delete'] as const)
  test(
    `다른 창이 삭제한 문서의 ${action}은 오류를 알리고 일정과 다른 문서를 보존한다`,
    { tag: '@scenario-C476' },
    async ({ page }) => {
      const { base, document, workspace, state } = await legacyOwner(page);
      let target = document;
      if (action === 'share' || action === 'revoke') {
        await button(page, '확정본 저장').click();
        await expect(page.locator('.document-badge')).toContainText('확정본');
        const list = await read(page, base);
        target = await read(page, `${base}/${list.find((r: { status: string }) => r.status === 'final').id}`);
      }
      if (action === 'revoke') {
        await button(page, '확정본 공유 링크 만들기').click();
        await expect(page.getByLabel('확정본 공유 주소')).toBeVisible();
      }
      expect((await page.request.delete(`${base}/${target.id}`, { data: { revision: target.revision } })).ok()).toBe(
        true,
      );
      const before = await read(page, base);
      if (action === 'delete') page.once('dialog', d => d.accept());
      await button(
        page,
        { finalize: '확정본 저장', share: '확정본 공유 링크 만들기', revoke: '공유 폐기', delete: '문서 삭제' }[action],
      ).click();
      await expect(page.locator('.documents-panel [role=alert]')).toContainText('문서를 찾을 수 없어요');
      expect(await read(page, base)).toEqual(before);
      expect(await read(page, `/api/state?workspace=${workspace}`)).toEqual(state);
    },
  );
test('여러 업무를 합친 이전 문서 행은 한 운영 업무로 덮어쓰지 않는다', { tag: '@scenario-C471' }, async ({ page }) => {
  const initial = await createOwnedWorkspace(page.request, '합친 문서 행');
  const data = legacyData();
  data.rows[1].taskIds = ['A', 'B'];
  const document = await seedLegacy(page.request, initial.workspaceId, data);
  await page.goto(`/workspace/${initial.workspaceId}`);
  await openLegacy(page, 'wbs', data.title);
  await page.getByLabel('협의된 업무 A 선택', { exact: true }).check();
  await button(page, '운영 일정 반영 미리보기').click();
  await expect(page.locator('.documents-panel [role=alert]')).toContainText('여러 업무');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await read(page, `/api/state?workspace=${initial.workspaceId}`)).toEqual(initial);
  expect(await read(page, `/api/workspaces/${initial.workspaceId}/documents/${document.id}`)).toEqual(document);
});
