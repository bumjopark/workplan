import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { createOwnedWorkspace } from '../tests/productHelpers';
import { importBoard, importRows, importXlsx, importFile } from '../tests/importFixture';
import { readFileSync } from 'node:fs';
import { readImportFile, matchColumns } from '../src/wbsImportFile';
import { previewWbsImport } from '../src/wbsImport';
import { taskTree } from '../src/taskHierarchy';
import { legacyData, seedLegacy, openLegacy } from '../tests/legacyDocuments';
import type { Board, BoardState } from '../src/types';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function setup(page: Page, board = importBoard()) {
  const created = await createOwnedWorkspace(page.request, '엑셀 가져오기');
  const workspace = created.workspaceId as string;
  const response = await page.request.put(`/api/state?workspace=${workspace}`, {
    data: { revision: created.revision, data: board },
  });
  expect(response.ok()).toBe(true);
  const before = (await response.json()) as BoardState;
  await page.goto(`/workspace/${workspace}`);
  return { workspace, before };
}
const state = async (request: APIRequestContext, workspace: string): Promise<BoardState> =>
  (await request.get(`/api/state?workspace=${workspace}`)).json();
async function open(page: Page, buffer?: Buffer, name = 'WBS.xlsx') {
  buffer ??= await importXlsx();
  await page.getByRole('tab', { name: 'WBS', exact: true }).click();
  await button(page, '엑셀 WBS 가져오기').click();
  await page.getByLabel('파일 (.xlsx · .csv)', { exact: true }).setInputFiles({
    name,
    mimeType: name.endsWith('.csv') ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer,
  });
  await expect(button(page, '가져오기 미리보기')).toBeVisible();
}
async function preview(page: Page) {
  await button(page, '가져오기 미리보기').click();
  await expect(page.getByRole('region', { name: '가져오기 미리보기' })).toBeVisible();
}
async function apply(page: Page) {
  await button(page, '확인한 가져오기 반영').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
function schedulesByPath(board: Board, schedule: BoardState['schedule']) {
  return Object.fromEntries(
    taskTree(board)
      .filter(r => schedule[r.task.id])
      .map(r => {
        const value = schedule[r.task.id];
        return [
          [
            board.categories.find(c => c.id === r.task.categoryId)!.name,
            ...r.ancestors.map(id => board.tasks.find(t => t.id === id)!.title),
            r.task.title,
          ].join(' › '),
          {
            ...value,
            ...(value.personDates
              ? {
                  personDates: Object.fromEntries(
                    Object.entries(value.personDates).map(([id, dates]) => [
                      board.people.find(p => p.id === id)!.name,
                      dates,
                    ]),
                  ),
                }
              : {}),
          },
        ];
      }),
  );
}

for (const width of [1440, 390])
  test(
    `소유자는 실제 엑셀 미리보기대로 한 번 저장하고 한 번 되돌린다 ${width}`,
    { tag: '@scenario-C489' },
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      const { workspace, before } = await setup(page),
        bytes = await importXlsx();
      const [sheet] = await readImportFile(importFile(bytes));
      const expected = previewWbsImport(before.data, sheet, 1, matchColumns(sheet.rows[0]));
      await open(page, bytes);
      await preview(page);
      const panel = page.getByRole('region', { name: '가져오기 미리보기' });
      await expect(panel).toContainText('새 카테고리 1 · 새 업무 5 · 새 담당자 2 · 빈 칸 채울 업무 1 (2칸)');
      await expect(panel.locator('tr').filter({ hasText: '화면 설계' })).toContainText('2026-10-13');
      await page.screenshot({ path: info.outputPath('import-preview.png') });
      await apply(page);
      const after = await state(page.request, workspace);
      expect(after.revision).toBe(before.revision + 1);
      expect(schedulesByPath(after.data, after.schedule)).toEqual(schedulesByPath(expected.board, expected.schedule));
      expect(after.data.tasks.find(t => t.id === 'A')).toMatchObject({
        owner: 'PM',
        deliverable: '초안',
        acceptance: '고객 승인',
      });
      await open(page, bytes);
      await preview(page);
      await expect(panel).toContainText('변경 없음');
      await expect(button(page, '확인한 가져오기 반영')).toBeDisabled();
      await button(page, '취소').click();
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(async () => (await state(page.request, workspace)).data).toEqual(before.data);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    },
  );

for (const failure of ['503', 'network'] as const)
  test(`가져오기 ${failure} 실패는 미리보기를 남기고 재시도한다`, { tag: '@scenario-C490' }, async ({ page }) => {
    const { workspace, before } = await setup(page);
    await open(page);
    await preview(page);
    await page.route('**/api/state?*', route =>
      route.request().method() === 'PUT'
        ? failure === '503'
          ? route.fulfill({ status: 503, json: { error: '잠시 후 다시 시도해 주세요.' } })
          : route.abort('failed')
        : route.continue(),
    );
    await button(page, '확인한 가져오기 반영').click();
    await expect(page.locator('.wbs-import > [role=alert]')).toBeVisible();
    await expect(page.locator('.import-preview')).toContainText('화면 설계');
    expect((await state(page.request, workspace)).data).toEqual(before.data);
    await page.unroute('**/api/state?*');
    await apply(page);
    expect((await state(page.request, workspace)).revision).toBe(before.revision + 1);
  });

test('다른 창의 변경은 덮어쓰지 않고 최신 일정으로 다시 미리본다', { tag: '@scenario-C491' }, async ({ page }) => {
  const { workspace, before } = await setup(page);
  await open(page);
  await preview(page);
  const changed = structuredClone(before.data);
  changed.tasks[0].owner = '다른 편집자';
  expect(
    (
      await page.request.put(`/api/state?workspace=${workspace}`, {
        data: { revision: before.revision, data: changed },
      })
    ).ok(),
  ).toBe(true);
  await button(page, '확인한 가져오기 반영').click();
  await expect(page.locator('.wbs-import > [role=alert]')).toContainText('다시 미리본');
  expect((await state(page.request, workspace)).data.tasks).toHaveLength(1);
  await preview(page);
  await apply(page);
  expect((await state(page.request, workspace)).data.tasks[0].owner).toBe('다른 편집자');
});

test(
  '방문자는 가져오기 버튼이 없고 비회원 편집자는 문서 요청 없이 가져온다',
  { tag: '@scenario-C492' },
  async ({ page: owner, browser, baseURL }) => {
    const { workspace } = await setup(owner);
    const base = `/api/workspaces/${workspace}`;
    const { url } = await (await owner.request.post(`${base}/share`, { data: {} })).json();
    expect((await owner.request.put(`${base}/editor-password`, { data: { password: 'Import26!!' } })).ok()).toBe(true);
    const context = await browser.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
    try {
      const page = await context.newPage();
      let docs = 0;
      page.on('request', r => {
        if (r.url().includes('/documents')) docs++;
      });
      await page.goto(url);
      await page.getByRole('tab', { name: 'WBS', exact: true }).click();
      await expect(button(page, '엑셀 WBS 가져오기')).toHaveCount(0);
      await page.getByLabel('워크스페이스 편집 비밀번호').fill('Import26!!');
      await button(page, '편집 시작').click();
      await expect(page.getByText('이 브라우저에서 편집 가능', { exact: true })).toBeVisible();
      await open(page);
      await preview(page);
      await apply(page);
      expect((await state(owner.request, workspace)).data.tasks).toHaveLength(6);
      expect(docs).toBe(0);
    } finally {
      await context.close();
    }
  },
);

test(
  '체험은 CP949와 엑셀을 브라우저 안에서 가져오고 새로 방문하면 초기화한다',
  { tag: '@scenario-C493' },
  async ({ page }) => {
    const calls: string[] = [];
    page.on('request', r => {
      if (new URL(r.url()).pathname.startsWith('/api/')) calls.push(r.url());
    });
    await page.goto('/demo');
    await button(page, '튜토리얼 건너뛰기').click();
    await open(page, readFileSync('tests/fixtures/import-cp949.csv'), '가져오기.csv');
    await preview(page);
    await apply(page);
    await expect(page.locator('.wbs-row')).toContainText(['-설계']);
    await open(page);
    await preview(page);
    await apply(page);
    await expect(page.locator('.wbs-row').filter({ hasText: 'API 구현' })).toHaveCount(1);
    await page.reload();
    await button(page, '튜토리얼 건너뛰기').click();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await expect(page.locator('.wbs-row').filter({ hasText: 'API 구현' })).toHaveCount(0);
    expect(calls).toEqual([]);
  },
);

test(
  '열 선택과 머리글 변경은 즉시 반영하고 오류 행을 모두 안내한다',
  { tag: '@scenario-C494' },
  async ({ page }, info) => {
    const { workspace, before } = await setup(page);
    const bytes = await importXlsx([
      ['제목'],
      ['번호', '작업명', '시작일', '근무일'],
      ['1', '기획'],
      ['1.1', '', '', 1],
      ['1.2', '날짜', '2026-13-01', 1],
      ['1.3', '기간', '', 261],
    ]);
    await open(page, bytes);
    await expect(page.getByLabel('머리글 행', { exact: true })).toHaveValue('2');
    await page.getByLabel('머리글 행', { exact: true }).focus();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('1');
    await expect(page.getByLabel('머리글 행', { exact: true })).toHaveValue('1');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('2');
    await page.getByLabel('업무명 열').selectOption('');
    await preview(page);
    await expect(page.locator('.import-preview [role=alert]')).toContainText('업무명 열');
    await page.locator('.wbs-import > details > summary').click();
    await page.getByLabel('업무명 열').selectOption('1');
    await preview(page);
    await expect(page.locator('.import-preview [role=alert]')).toContainText('4행');
    await expect(page.locator('.import-preview [role=alert]')).toContainText('5행');
    await expect(page.locator('.import-preview [role=alert]')).toContainText('6행');
    await expect(button(page, '확인한 가져오기 반영')).toBeDisabled();
    expect((await state(page.request, workspace)).data).toEqual(before.data);
    await page.screenshot({ path: info.outputPath('import-errors.png') });
  },
);

test('D23의 안내·A′·요약 기간을 실제 저장하고 한 번에 되돌린다', { tag: '@scenario-C495' }, async ({ page }, info) => {
  const { workspace, before } = await setup(page);
  const bytes = await importXlsx([
    importRows()[0],
    ['1', '기획'],
    ['1.1', '요구사항 정리'],
    ['1.1.1', '요구사항 인터뷰', '지수', '2026-10-12', '', 2],
  ]);
  await open(page, bytes);
  await preview(page);
  await expect(page.locator('.import-preview')).toContainText('요구사항 정리의 배정을 같은 이름의 하위 업무로 옮겨요');
  await expect(
    page.locator('.import-preview tbody tr').filter({ hasText: '기존 업무 유지' }).locator('td').nth(5),
  ).toHaveText('5');
  await page.screenshot({ path: info.outputPath('assignment-transfer.png') });
  await apply(page);
  const after = await state(page.request, workspace);
  const child = after.data.tasks.find(t => t.parentId === 'A' && t.title === '요구사항 정리')!;
  expect(after.schedule[child.id].dates).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
  await expect(page.locator('.wbs-row[data-task-id="A"]')).toContainText('2026-10-13');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await state(page.request, workspace)).data).toEqual(before.data);
});

test('실제 내려받은 WBS 엑셀과 일정 CSV를 빈 공간에서 복원한다', { tag: '@scenario-C496' }, async ({ page }, info) => {
  const board = importBoard();
  Object.assign(board.tasks[0], { status: 'doing', progress: 60 });
  board.tasks.push({
    ...board.tasks[0],
    id: 'dash',
    title: '-검토',
    assigneeIds: [],
    duration: null,
    earliestStart: '',
    code: 'CHECK',
    notes: 'CSV 메모',
  });
  board.tasks.push({
    ...board.tasks[0],
    id: 'M',
    title: '출시',
    assigneeIds: [],
    duration: 0,
    earliestStart: '2026-10-30',
    milestone: true,
    status: 'done',
  });
  const { workspace } = await setup(page, board);
  await open(page);
  await preview(page);
  await apply(page);
  const source = await state(page.request, workspace);
  await page.getByRole('tab', { name: 'WBS', exact: true }).click();
  let download = page.waitForEvent('download');
  await button(page, 'WBS 엑셀 다운로드').click();
  const xlsx = info.outputPath('source.xlsx');
  await (await download).saveAs(xlsx);
  await page.getByRole('tab', { name: '일정', exact: true }).click();
  await button(page, '내보내기').click();
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: /일정 CSV 다운로드/ }).click();
  const csv = info.outputPath('source.csv');
  await (await download).saveAs(csv);
  const shape = (b: Board, kind: 'xlsx' | 'csv') =>
    taskTree(b).map(r => ({
      number: r.number,
      title: r.task.title,
      parent: r.ancestors.map(id => b.tasks.find(t => t.id === id)!.title),
      milestone: !!r.task.milestone,
      ...(kind === 'xlsx'
        ? {
            owner: r.task.owner || '',
            deliverable: r.task.deliverable || '',
            acceptance: r.task.acceptance || '',
            ...(!r.summary ? { status: r.task.status ?? 'todo', progress: r.task.progress ?? 0 } : {}),
          }
        : {
            code: r.task.code,
            days: r.task.duration,
            notes: r.task.notes,
            ...(!r.summary ? { progress: r.task.progress ?? 0 } : {}),
          }),
    }));
  for (const kind of ['xlsx', 'csv'] as const) {
    const current = await state(page.request, workspace);
    const blank = { ...source.data, tasks: [], categories: [], people: [], plan: [] };
    expect(
      (
        await page.request.put(`/api/state?workspace=${workspace}`, {
          data: { revision: current.revision, data: blank },
        })
      ).ok(),
    ).toBe(true);
    await page.reload();
    await open(page, readFileSync(kind === 'xlsx' ? xlsx : csv), `source.${kind}`);
    await preview(page);
    await apply(page);
    expect(shape((await state(page.request, workspace)).data, kind)).toEqual(shape(source.data, kind));
  }
});

test('미리보기 중 이탈 경고·탭 보호와 편집 권한 회수', { tag: '@scenario-C497' }, async ({ page }) => {
  const { workspace } = await setup(page);
  await open(page);
  await preview(page);
  await expect(page.getByRole('tab', { name: '인력·공수', exact: true })).toBeDisabled();
  const warned = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(warned).toBe(true);
  await page.route('**/api/state?*', route =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 403, json: { error: '편집 권한이 끝났어요.' } })
      : route.continue(),
  );
  await button(page, '확인한 가져오기 반영').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await state(page.request, workspace)).data.tasks).toHaveLength(1);
});

test('서버 반영 뒤 응답 유실도 재확인 후 중복을 만들지 않는다', { tag: '@scenario-C498' }, async ({ page }) => {
  const { workspace, before } = await setup(page);
  await open(page);
  await preview(page);
  await page.route('**/api/state?*', async route => {
    if (route.request().method() === 'PUT') {
      await route.fetch();
      await route.abort('failed');
    } else await route.continue();
  });
  await button(page, '확인한 가져오기 반영').click();
  await expect(page.locator('.wbs-import > [role=alert]')).toBeVisible();
  await page.unroute('**/api/state?*');
  await button(page, '확인한 가져오기 반영').click();
  await expect(page.locator('.wbs-import > [role=alert]')).toContainText('다시 미리본');
  await preview(page);
  await expect(page.locator('.import-preview')).toContainText('변경 없음');
  expect((await state(page.request, workspace)).revision).toBe(before.revision + 1);
  expect((await state(page.request, workspace)).data.tasks).toHaveLength(6);
});

test(
  '이전 문서의 실제 WBS 정의서 엑셀은 기존 업무의 빈 칸만 채운다',
  { tag: '@scenario-C487' },
  async ({ page }, info) => {
    const { workspace, before } = await setup(page);
    const data = legacyData('wbs');
    data.rows = [
      { ...data.rows[0], id: 'category', parentId: null, title: '기획', owner: '', deliverable: '', acceptance: '' },
      {
        ...data.rows[1],
        id: 'leaf',
        parentId: 'category',
        title: '요구사항 정리',
        owner: '이전 PM',
        deliverable: '덮어쓰면 안 됨',
        acceptance: '이전 완료 기준',
      },
    ];
    await seedLegacy(page.request, workspace, data);
    await openLegacy(page, 'wbs', data.title);
    const download = page.waitForEvent('download');
    await button(page, '엑셀 다운로드').click();
    const path = info.outputPath('old-wbs.xlsx');
    await (await download).saveAs(path);
    await open(page, readFileSync(path));
    await page.getByLabel('시트', { exact: true }).selectOption({ label: 'WBS 정의서' });
    await preview(page);
    await apply(page);
    const after = await state(page.request, workspace);
    expect(after.data.tasks).toHaveLength(1);
    expect(after.data.tasks[0]).toMatchObject({ owner: '이전 PM', deliverable: '초안', acceptance: '이전 완료 기준' });
    expect(after.schedule).toEqual(before.schedule);
  },
);

test(
  '화면 파일 수신이 끊겨도 가져오기 화면이 열리고 CSV는 반영하며 엑셀은 이유를 알린다',
  { tag: '@scenario-C499' },
  async ({ page }) => {
    await page.goto('/demo');
    await button(page, '튜토리얼 건너뛰기').click();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await expect(page.locator('.wbs-table')).toBeVisible();
    // As in C279: after the first load, every later screen download fails with 520.
    await page.route('**/assets/*.js', route =>
      route.fulfill({ status: 520, contentType: 'text/plain', body: 'temporary gateway error' }),
    );
    await button(page, '엑셀 WBS 가져오기').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const input = page.getByLabel('파일 (.xlsx · .csv)', { exact: true });
    await input.setInputFiles({
      name: 'WBS.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await importXlsx(),
    });
    await expect(dialog.getByRole('alert')).toContainText('CSV로 저장해 가져와 주세요');
    await input.setInputFiles({
      name: '연결 확인.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('번호,업무명,근무일\r\n1,연결 확인\r\n1.1,오프라인 가져오기,2\r\n'),
    });
    await preview(page);
    await apply(page);
    await expect(page.locator('.wbs-row').filter({ hasText: '오프라인 가져오기' })).toHaveCount(1);
    await expect(page.getByText('화면을 표시하지 못했어요')).toHaveCount(0);
  },
);

test(
  '미리보기는 계산 중임을 먼저 알리고 데스크톱에서 날짜 열이 잘리지 않는다',
  { tag: '@scenario-C500' },
  async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/demo');
    await button(page, '튜토리얼 건너뛰기').click();
    await open(page);
    // Hold timers so the deferred engine pass cannot start before the status is checked.
    await page.clock.pauseAt(Date.now() + 60_000);
    await button(page, '가져오기 미리보기').click();
    const status = page.getByRole('status').filter({ hasText: '미리보기를 계산하고 있어요' });
    await expect(status).toBeVisible();
    await expect(button(page, '가져오기 미리보기')).toBeDisabled();
    await page.clock.resume();
    const panel = page.getByRole('region', { name: '가져오기 미리보기' });
    await expect(panel).toBeVisible();
    await expect(status).toHaveCount(0);
    // The demo board shifts the file dates, so the difference column has content to fit.
    await expect(panel).toContainText('파일 종료 10/13 → 계산');
    const scroll = panel.locator('.import-table-scroll');
    expect(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(panel.locator('td.import-date').first()).toHaveCSS('white-space', 'nowrap');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const box = await page.getByRole('dialog').boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  },
);
