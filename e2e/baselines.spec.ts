import { test, expect, type Page, type APIRequestContext } from '../tests/scheduleFixtures';
import { state, write } from '../tests/rangeTestHelpers';
import {
  baselineBoard,
  baselineState,
  independentBaselineBoard,
  largeBaselineBoard,
  unknownBaselineBoard,
} from '../tests/baselineFixture';
import { hierarchyTask } from '../tests/hierarchyFixture';
import { captureBaseline, type BaselineDocument } from '../src/baselines';
import ExcelJS from 'exceljs';

const base = '/api/workspaces/schedule-test/documents';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const name = (page: Page) => page.getByLabel('기준선 이름', { exact: true });
const picker = (page: Page) => page.getByLabel('저장한 기준선', { exact: true });
const view = (page: Page) => page.getByLabel('기준선 표 보기', { exact: true });
async function open(page: Page) {
  await page.goto('/workspace/schedule-test');
  await page.getByRole('tab', { name: 'WBS', exact: true }).click();
  await page.locator('.baseline-disclosure > summary').click();
  await expect(name(page)).toBeVisible();
}
async function save(page: Page, title = '협의 기준선') {
  await name(page).pressSequentially(title);
  await button(page, '기준선 저장').click();
  await expect(page.locator('.baseline-panel > h2')).toHaveText(title);
  await expect(name(page)).toHaveValue('');
}
async function create(request: APIRequestContext, data = captureBaseline(baselineState(), 'API 기준선')) {
  const response = await request.post(base, { data: { id: crypto.randomUUID(), data } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json() as Promise<BaselineDocument>;
}
async function selected(request: APIRequestContext, page: Page) {
  return (await request.get(`${base}/${await picker(page).inputValue()}`)).json() as Promise<BaselineDocument>;
}
test.beforeEach(async ({ request }) => {
  await write(request, baselineBoard());
  const rows = await (await request.get(base)).json();
  for (const row of rows)
    if (row.kind === 'baseline')
      expect((await request.delete(`${base}/${row.id}`, { data: { revision: row.revision } })).ok()).toBeTruthy();
});

test(
  '소유자 기준선은 펼칠 때만 읽고 순간의 값·리비전을 불변 보관한다',
  { tag: '@scenario-C428' },
  async ({ page, request }, info) => {
    let reads = 0;
    page.on('request', r => {
      if (r.url().includes('/documents')) reads++;
    });
    await page.goto('/workspace/schedule-test');
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await expect(page.locator('.baseline-disclosure')).toBeVisible();
    expect(reads).toBe(0);
    const revision = (await state(request)).revision;
    await page.locator('.baseline-disclosure > summary').click();
    await save(page);
    const record = await selected(request, page);
    expect(record.status).toBe('final');
    expect(record.data.sourceRevision).toBe(revision);
    expect(record.data.tasks[0]).toMatchObject({ title: '업무 A', start: '2026-10-05', end: '2026-10-12', days: 5 });
    await view(page).selectOption('people');
    await expect(page.locator('.baseline-mm-table tbody')).toContainText('0.250');
    await page.locator('.baseline-mm-table').scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('snapshot-mm.png') });
    const changed = baselineBoard();
    changed.tasks[0].title = '현재만 바뀜';
    changed.hoursPerMonth = 200;
    await write(request, changed);
    const after = await request.get(`${base}/${record.id}`);
    expect((await after.json()).data).toEqual(record.data);
    expect((await after.json()).revision).toBe(record.revision);
    await page.reload();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await page.locator('.baseline-disclosure > summary').click();
    await picker(page).selectOption(record.id);
    await expect(page.locator('.baseline-wbs-table tbody')).toContainText('업무 A');
    await expect(page.locator('.baseline-wbs-table tbody')).not.toContainText('현재만 바뀜');
  },
);

test(
  '체험 기준선은 서버 요청 없이 탭·접힘 동안 남고 재방문하면 초기화한다',
  { tag: '@scenario-C427' },
  async ({ page }) => {
    let calls = 0;
    page.on('request', r => {
      if (new URL(r.url()).pathname.startsWith('/api/')) calls++;
    });
    await page.goto('/demo');
    await button(page, '튜토리얼 건너뛰기').click();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await page.locator('.baseline-disclosure > summary').click();
    await save(page, '브라우저 협의안');
    await page.locator('.baseline-disclosure > summary').click();
    await page.locator('.baseline-disclosure > summary').click();
    await expect(page.locator('.baseline-panel > h2')).toHaveText('브라우저 협의안');
    await page.getByRole('tab', { name: '일정', exact: true }).click();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await page.locator('.baseline-disclosure > summary').click();
    await picker(page).selectOption({ label: '브라우저 협의안' });
    await expect(page.locator('.baseline-panel > h2')).toHaveText('브라우저 협의안');
    expect(calls).toBe(0);
    page.once('dialog', dialog => dialog.accept());
    await button(page, '기준선 삭제').click();
    await expect(picker(page).locator('option')).toHaveCount(1);
    await save(page, '다시 보관');
    await page.reload();
    await button(page, '튜토리얼 건너뛰기').click();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await page.locator('.baseline-disclosure > summary').click();
    await expect(picker(page).locator('option')).toHaveCount(1);
    expect(calls).toBe(0);
  },
);

test(
  '공개 기준선은 저장 당시 0.250만 표시·다운로드하며 비공개 연결을 숨긴다',
  { tag: '@scenario-C429' },
  async ({ page, request, browser, baseURL }, info) => {
    await open(page);
    await save(page);
    const record = await selected(request, page);
    await button(page, '기준선 공유 링크 만들기').click();
    const link = await page.getByLabel('기준선 공유 링크', { exact: true }).inputValue();
    const changed = baselineBoard();
    changed.name = '비공개 현재 프로젝트';
    changed.tasks[0].title = '비공개 현재 업무';
    changed.hoursPerMonth = 200;
    await write(request, changed);
    const guest = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const other = await guest.newPage();
    try {
      const response = await guest.request.get('/api/document-shares/' + new URL(link).pathname.split('/').at(-1));
      expect(response.ok()).toBeTruthy();
      const text = await response.text();
      for (const secret of [
        '비공개 현재 프로젝트',
        '비공개 현재 업무',
        '공개하면 안 되는 메모',
        'schedule-owner@example.com',
        'schedule-test',
      ])
        expect(text).not.toContain(secret);
      const publicData = (await response.json()).data;
      expect(publicData.rows[0].taskIds).toEqual([]);
      expect(publicData.rows[1].personId).toBeNull();
      expect(publicData.tasks[0]).not.toHaveProperty('id');
      await other.goto(link);
      await expect(other.getByRole('heading', { name: record.data.title, exact: true })).toBeVisible();
      await expect(other.getByLabel('현재 일정과 비교')).toHaveCount(0);
      await view(other).selectOption('people');
      await expect(other.locator('.baseline-mm-table tbody')).toContainText('0.250');
      await expect(other.locator('.baseline-conversion')).toHaveText('1 M/M = 160시간');
      const downloaded = other.waitForEvent('download');
      await button(other, '엑셀 다운로드').click();
      const book = new ExcelJS.Workbook();
      await book.xlsx.readFile((await (await downloaded).path())!);
      expect(book.worksheets).toHaveLength(3);
      expect(book.worksheets[1].getCell('B4').value).toBe(0.25);
      await other.screenshot({ path: info.outputPath('public-baseline.png') });
    } finally {
      await guest.close();
    }
  },
);

test(
  '비교 화면에서 +2·−0.125·현재 환산 안내와 추가·삭제를 확인한다',
  { tag: '@scenario-C430' },
  async ({ page, request }, info) => {
    const board = baselineBoard();
    board.tasks.push(
      hierarchyTask('D', { title: '삭제할 업무', assigneeIds: ['p'], duration: 2, earliestStart: '2026-10-13' }),
    );
    await write(request, board);
    await open(page);
    await save(page);
    board.tasks[0].earliestStart = '2026-10-07';
    await write(request, board);
    await expect(page.getByRole('button', { name: '업무 A 시작일', exact: true })).toContainText('2026-10-07', {
      timeout: 10000,
    });
    await page.getByLabel('현재 일정과 비교', { exact: true }).check();
    const row = page.locator('.baseline-comparison-table tbody tr').filter({ hasText: '업무 A' });
    await expect(row.locator('td').nth(4)).toHaveText('+2');
    await expect(row.locator('td').nth(7)).toHaveText('+2');
    board.tasks[0].load = { p: 50 };
    await write(request, board);
    await view(page).selectOption('people');
    await expect(page.locator('.baseline-mm-table tbody')).toContainText('−0.125', { timeout: 10000 });
    board.tasks[0].load = { p: 100 };
    board.hoursPerMonth = 200;
    board.tasks = [board.tasks[0], hierarchyTask('C', { title: '추가한 업무' })];
    await write(request, board);
    await expect(page.locator('.baseline-conversion-notice')).toContainText('200시간', { timeout: 10000 });
    // A's five days and deleted D's two days were captured: 56h / 200h = 0.280.
    await expect(page.locator('.baseline-mm-table tbody tr')).toHaveText('민수0.2800.200−0.080');
    await view(page).selectOption('wbs');
    await expect(page.locator('.baseline-comparison-table')).toContainText('기준선 이후 추가');
    await expect(page.locator('.baseline-comparison-table')).toContainText('기준선 이후 삭제');
    await expect(page.locator('.baseline-comparison-table')).toContainText('삭제할 업무');
    const deleted = page.locator('.baseline-comparison-table tbody tr').filter({ hasText: '삭제할 업무' });
    await expect(deleted).toContainText('2026-10-13');
    await expect(deleted).toContainText('2026-10-14');
    await page.locator('.baseline-comparison-table').scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('comparison.png') });
  },
);

test('비교 미정 칸에는 확인된 +0.100을 작게 표시한다', { tag: '@scenario-C430' }, async ({ page, request }) => {
  const board = unknownBaselineBoard();
  await write(request, board);
  await open(page);
  await save(page);
  board.tasks = [board.tasks[0]];
  board.tasks[0].load = { p: 60 };
  await write(request, board);
  await page.getByLabel('현재 일정과 비교', { exact: true }).check();
  await view(page).selectOption('people');
  await expect(page.locator('.baseline-mm-table tbody small').last()).toHaveText('확인된 차이 +0.100', {
    timeout: 10000,
  });
});

test(
  '비교 차이는 보인 두 값의 차이라 0.063→0.125는 +0.062, 삭제는 −0.063이다',
  { tag: '@scenario-C447' },
  async ({ page, request }) => {
    // 25% of 480 minutes for five workdays is 600 minutes: 600 / 9600 = 0.0625, shown as 0.063.
    const board = baselineBoard();
    board.tasks[0].load = { p: 25 };
    await write(request, board);
    await open(page);
    await save(page);
    board.tasks[0].load = { p: 50 };
    await write(request, board);
    await page.getByLabel('현재 일정과 비교', { exact: true }).check();
    await view(page).selectOption('people');
    await expect(page.locator('.baseline-mm-table tbody tr')).toHaveText('민수0.0630.125+0.062', { timeout: 10000 });
    await view(page).selectOption('tasks');
    await expect(page.locator('.baseline-mm-table tbody tr')).toHaveText('1.1업무 A0.0630.125+0.062');
    board.tasks = [];
    await write(request, board);
    await expect(page.locator('.baseline-mm-table tbody tr')).toHaveText('1.1업무 A0.0630.000−0.063', {
      timeout: 10000,
    });
  },
);

test.describe(() => {
  // The browser runs in Seoul; the stored capturedAt is UTC, so the sheet must show UTC + 9 hours.
  test.use({ timezoneId: 'Asia/Seoul' });
  test(
    '업무별 M/M 표와 엑셀에 WBS 번호가 있고 엑셀 저장 시각은 현지 시각이다',
    { tag: '@scenario-C448' },
    async ({ page, request }) => {
      const board = baselineBoard();
      board.tasks = [hierarchyTask('S'), { ...board.tasks[0], parentId: 'S' }];
      await write(request, board);
      await open(page);
      await save(page);
      await view(page).selectOption('tasks');
      await expect(page.locator('.baseline-mm-table thead th').first()).toHaveText('번호');
      await expect(page.locator('.baseline-mm-table tbody tr')).toHaveText(['1.1S0.250', '1.1.1업무 A0.250']);
      await page.getByLabel('현재 일정과 비교', { exact: true }).check();
      await expect(page.locator('.baseline-mm-table tbody tr').last()).toHaveText('1.1.1업무 A0.2500.2500.000');
      const record = await selected(request, page);
      const seoul = new Date(Date.parse(record.data.capturedAt) + 9 * 3_600_000).toISOString();
      const downloaded = page.waitForEvent('download');
      await button(page, '기준선 엑셀 다운로드').click();
      const book = new ExcelJS.Workbook();
      await book.xlsx.readFile((await (await downloaded).path())!);
      const tasks = book.getWorksheet('업무별 MM')!;
      expect(tasks.getCell('A2').value).toBe(
        `저장 시각 ${seoul.slice(0, 10)} ${seoul.slice(11, 16)} · 1 M/M = 160시간`,
      );
      expect([1, 2, 3].map(column => tasks.getRow(5).getCell(column).value)).toEqual(['1.1.1', '업무 A', 0.25]);
      expect(book.getWorksheet('현재와 비교')!.getSheetValues()).toContainEqual([
        ,
        '1.1.1',
        '업무 A',
        '2026-10',
        0.25,
        0.25,
        0,
      ]);
    },
  );
});

test('기준선 이름 실제 키 입력과 중간 커서를 유지한다', { tag: '@scenario-C431' }, async ({ page }) => {
  await open(page);
  await name(page).click();
  await page.keyboard.type('abc');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('xy');
  await expect(name(page)).toHaveValue('axybc');
  expect(await name(page).evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(3);
  await page.keyboard.press('Escape');
  await expect(name(page)).toHaveValue('');
});
test('기준선 이름 한글 IME 조합을 보관한다', { tag: '@scenario-C431' }, async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium CDP IME');
  await open(page);
  await name(page).click();
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const word of [
      ['ㅎ', '혀', '협'],
      ['ㅇ', '의'],
    ]) {
      for (const text of word)
        await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await cdp.send('Input.insertText', { text: word.at(-1)! });
    }
    await expect(name(page)).toHaveValue('협의');
    await button(page, '기준선 저장').click();
    await expect(page.locator('.baseline-panel > h2')).toHaveText('협의');
  } finally {
    await cdp.detach();
  }
});

test(
  '공백 기준선 이름은 입력과 이유를 남기고 보내기 전에 거절된다',
  { tag: '@scenario-C431' },
  async ({ page, request }) => {
    await open(page);
    const before = await (await request.get(base)).json();
    let posts = 0;
    page.on('request', r => {
      if (r.url().includes('/documents') && r.method() === 'POST') posts++;
    });
    await name(page).pressSequentially('   ');
    await button(page, '기준선 저장').click();
    await expect(page.locator('.baseline-panel [role="alert"]')).toContainText('기준선 이름');
    await expect(name(page)).toHaveValue('   ');
    expect(posts).toBe(0);
    expect(await (await request.get(base)).json()).toEqual(before);
    await name(page).press('Escape');
    await expect(name(page)).toHaveValue('');
  },
);

for (const failure of ['503', 'network'] as const) {
  for (const action of ['create', 'share', 'revoke', 'delete'] as const)
    test(
      `기준선 ${action} ${failure} 실패는 내용을 지키고 재시도한다`,
      { tag: `@scenario-C${{ create: 432, share: 433, revoke: 434, delete: 435 }[action]}` },
      async ({ page, request }) => {
        await open(page);
        if (action !== 'create') await save(page);
        if (action === 'revoke') await button(page, '기준선 공유 링크 만들기').click();
        const before = await (await request.get(base)).json();
        const method = action === 'revoke' || action === 'delete' ? 'DELETE' : 'POST';
        await page.route('**/documents**', async route => {
          if (route.request().method() !== method) return route.continue();
          if (failure === 'network') await route.abort('failed');
          else await route.fulfill({ status: 503, json: { error: '기준선 저장을 다시 시도해 주세요.' } });
        });
        const target = {
          create: '기준선 저장',
          share: '기준선 공유 링크 만들기',
          revoke: '기준선 공유 끊기',
          delete: '기준선 삭제',
        }[action];
        if (action === 'create') await name(page).pressSequentially('남아야 할 이름');
        if (action === 'delete') page.once('dialog', dialog => dialog.accept());
        await button(page, target).click();
        await expect(page.locator('.baseline-panel [role="alert"]')).toBeVisible();
        expect(await (await request.get(base)).json()).toEqual(before);
        if (action === 'create') await expect(name(page)).toHaveValue('남아야 할 이름');
        else await expect(page.locator('.baseline-panel > h2')).toBeVisible();
        await page.unroute('**/documents**');
        if (action === 'delete') page.once('dialog', dialog => dialog.accept());
        await button(page, target).click();
        if (action === 'create') await expect(page.locator('.baseline-panel > h2')).toHaveText('남아야 할 이름');
        if (action === 'share') await expect(page.getByLabel('기준선 공유 링크', { exact: true })).toBeVisible();
        if (action === 'revoke') await expect(page.getByLabel('기준선 공유 링크', { exact: true })).toHaveCount(0);
        if (action === 'delete') await expect(page.locator('.baseline-panel > h2')).toHaveCount(0);
        await expect(page.locator('.baseline-panel [role="alert"]')).toHaveCount(0);
      },
    );
  for (const action of ['list', 'get'] as const)
    test(
      `기준선 ${action} ${failure} 조회 실패에서 재시도한다`,
      { tag: '@scenario-C436' },
      async ({ page, request }) => {
        const record = await create(request);
        await page.route(`**${base}${action === 'get' ? '/' + record.id : ''}`, async route =>
          failure === 'network'
            ? route.abort('failed')
            : route.fulfill({ status: 503, json: { error: '기준선 조회를 다시 시도해 주세요.' } }),
        );
        await open(page);
        if (action === 'get') await picker(page).selectOption(record.id);
        await expect(page.locator('.baseline-panel [role="alert"]')).toBeVisible();
        await page.unrouteAll({ behavior: 'wait' });
        await button(page, action === 'get' ? '기준선 다시 열기' : '기준선 목록 새로고침').click();
        if (action === 'list') await picker(page).selectOption(record.id);
        await expect(page.locator('.baseline-panel > h2')).toHaveText(record.data.title);
      },
    );
}

test(
  '응답을 잃은 기준선 저장 재시도는 같은 스냅샷 하나만 만든다',
  { tag: '@scenario-C432' },
  async ({ page, request }) => {
    await open(page);
    let failed = false;
    await page.route('**/documents', async route => {
      if (route.request().method() !== 'POST' || failed) return route.continue();
      failed = true;
      await route.fetch();
      await route.abort('failed');
    });
    await name(page).pressSequentially('응답 유실');
    await button(page, '기준선 저장').click();
    await expect(page.locator('.baseline-panel [role="alert"]')).toBeVisible();
    const first = await (await request.get(base)).json();
    expect(first.filter((row: { kind: string }) => row.kind === 'baseline')).toHaveLength(1);
    const body = await (await request.get(`${base}/${first[0].id}`)).json();
    await button(page, '기준선 저장').click();
    await expect(page.locator('.baseline-panel > h2')).toHaveText('응답 유실');
    expect(await selected(request, page)).toEqual(body);
    expect(
      (await (await request.get(base)).json()).filter((row: { kind: string }) => row.kind === 'baseline'),
    ).toHaveLength(1);
  },
);

for (const editor of [false, true])
  test(
    `공유 ${editor ? '편집자' : '방문자'}는 기준선과 문서 요청이 없다`,
    { tag: '@scenario-C437' },
    async ({ request, browser, baseURL }) => {
      const record = await create(request);
      expect(record.data.kind).toBe('baseline');
      const shared = await (await request.post('/api/workspaces/schedule-test/share', { data: {} })).json();
      if (editor)
        expect(
          (
            await request.put('/api/workspaces/schedule-test/editor-password', { data: { password: 'Test1234!' } })
          ).ok(),
        ).toBeTruthy();
      const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
      try {
        if (editor)
          expect(
            (
              await visitor.request.post('/api/workspaces/schedule-test/editor-session', {
                params: { share: shared.url.split('/').at(-1) },
                data: { password: 'Test1234!' },
                headers: { Origin: baseURL! },
              })
            ).ok(),
          ).toBeTruthy();
        const page = await visitor.newPage();
        let calls = 0;
        page.on('request', r => {
          if (r.url().includes('/documents')) calls++;
        });
        await page.goto(shared.url);
        await page.getByRole('tab', { name: 'WBS', exact: true }).click();
        await expect(page.locator('.wbs-table')).toBeVisible();
        await expect(page.locator('.baseline-disclosure')).toHaveCount(0);
        await expect(page.locator('.legacy-documents')).toHaveCount(0);
        expect(calls).toBe(0);
      } finally {
        await visitor.close();
      }
    },
  );

test(
  '2MB를 넘는 기준선은 전송 전 거절하고 이름·일정·문서를 보존한다',
  { tag: '@scenario-C438' },
  async ({ page, request }) => {
    const board = largeBaselineBoard();
    const original = await write(request, board);
    await open(page);
    let writes = 0;
    page.on('request', r => {
      if (r.url().includes('/documents') && r.method() === 'POST') writes++;
    });
    await name(page).pressSequentially('큰 협의안');
    await button(page, '기준선 저장').click();
    await expect(page.locator('.baseline-panel [role="alert"]')).toContainText('아직 저장되지 않았어요');
    await expect(name(page)).toHaveValue('큰 협의안');
    expect(writes).toBe(0);
    expect((await state(request)).data).toEqual(original.data);
    expect(
      (await (await request.get(base)).json()).filter((row: { kind: string }) => row.kind === 'baseline'),
    ).toHaveLength(0);
  },
);

test('기준선 이름 미저장은 접기·탭 이동·새로고침에서 지킨다', { tag: '@scenario-C439' }, async ({ page }) => {
  await open(page);
  await name(page).pressSequentially('미저장');
  await page.locator('.baseline-disclosure > summary').click();
  await expect(name(page)).toBeVisible();
  await expect(page.getByRole('tab', { name: '인력·공수', exact: true })).toBeDisabled();
  await expect(page.getByText('변경을 저장하거나 취소한 뒤 이동하세요.', { exact: true })).toBeVisible();
  const warning = page.waitForEvent('dialog');
  const reload = page.reload({ timeout: 5000 }).catch(() => null);
  const dialog = await warning;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await reload;
  await expect(name(page)).toHaveValue('미저장');
  await name(page).press('Escape');
  await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
  await expect(page.getByRole('tab', { name: '인력·공수', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test(
  '늦게 도착한 기준선 목록은 방금 저장한 기준선을 지우지 않는다',
  { tag: '@scenario-C441' },
  async ({ page, request }) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    let delayed = false;
    await page.route(`**${base}`, async route => {
      if (route.request().method() !== 'GET' || delayed) return route.continue();
      delayed = true;
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    });
    try {
      await open(page);
      await save(page, '새 기준선');
      release();
      await expect(picker(page).locator('option')).toHaveCount(2);
      await expect(picker(page)).not.toHaveValue('');
      await expect(page.locator('.baseline-panel > h2')).toHaveText('새 기준선');
      expect((await selected(request, page)).data.title).toBe('새 기준선');
    } finally {
      release();
    }
  },
);

test('독립 배정의 기준선 근무일은 WBS와 같은 2일이다', { tag: '@scenario-C442' }, async ({ page, request }) => {
  await write(request, independentBaselineBoard());
  await open(page);
  await save(page);
  await expect(page.locator('.wbs-row[data-task-id="A"] [data-col="days"]')).toHaveText('2');
  const row = page.locator('.baseline-wbs-table tbody tr').filter({ hasText: '독립 배정' });
  await expect(row.locator('td').nth(8)).toHaveText('2');
  expect((await selected(request, page)).data.tasks[0].days).toBe(4);
});

test(
  '기준선은 진행 중인 WBS 칸 저장을 기다리고 최신 업무명과 버전을 보관한다',
  { tag: '@scenario-C444' },
  async ({ page, request }) => {
    await open(page);
    let release!: () => void, sent!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const sending = new Promise<void>(resolve => {
      sent = resolve;
    });
    await page.route('**/api/state?*', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      sent();
      await gate;
      await route.continue();
    });
    try {
      await button(page, '업무 A 업무명').click();
      const cell = page.getByRole('textbox', { name: '업무 A 업무명', exact: true });
      await cell.press('ControlOrMeta+A');
      await cell.pressSequentially('저장 후 업무');
      await name(page).pressSequentially('저장 기다림');
      await sending;
      await button(page, '기준선 저장').click();
      release();
      await expect(page.locator('.baseline-panel > h2')).toHaveText('저장 기다림');
      const document = await selected(request, page),
        current = await state(request);
      expect(document.data.tasks[0].title).toBe('저장 후 업무');
      expect(document.data.sourceRevision).toBe(current.revision);
    } finally {
      release();
    }
  },
);

for (const failure of ['invalid', '503', 'network'] as const)
  test(
    `WBS ${failure} 입력은 기준선 저장을 막고 정리 후 재시도한다`,
    { tag: '@scenario-C445' },
    async ({ page, request }) => {
      await open(page);
      let posts = 0;
      page.on('request', r => {
        if (r.url().includes('/documents') && r.method() === 'POST') posts++;
      });
      if (failure !== 'invalid')
        await page.route('**/api/state?*', async route => {
          if (route.request().method() !== 'PUT') return route.continue();
          if (failure === 'network') await route.abort('failed');
          else await route.fulfill({ status: 503, json: { error: '일정 저장을 다시 시도해 주세요.' } });
        });
      await button(page, '업무 A 근무일').click();
      const cell = page.getByRole('spinbutton', { name: '업무 A 근무일', exact: true });
      await cell.fill(failure === 'invalid' ? '0' : '3');
      await name(page).pressSequentially('입력 보호');
      await button(page, '기준선 저장').click();
      await expect(page.locator('.baseline-panel [role="alert"]')).toContainText('열린 업무 칸');
      await expect(name(page)).toHaveValue('입력 보호');
      await expect(cell).toHaveValue(failure === 'invalid' ? '0' : '3');
      expect(posts).toBe(0);
      expect((await state(request)).data.tasks[0].duration).toBe(5);
      if (failure === 'invalid') await cell.press('Escape');
      else await page.unroute('**/api/state?*');
      await button(page, '기준선 저장').click();
      await expect(page.locator('.baseline-panel > h2')).toHaveText('입력 보호');
      expect((await selected(request, page)).data.tasks[0].days).toBe(failure === 'invalid' ? 5 : 3);
    },
  );

for (const failure of ['503', 'network'] as const)
  test(
    `늦은 목록 ${failure} 오류는 방금 저장한 기준선의 성공을 덮지 않는다`,
    { tag: '@scenario-C441' },
    async ({ page }) => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => {
        release = resolve;
      });
      await page.route(`**${base}`, async route => {
        if (route.request().method() !== 'GET') return route.continue();
        await gate;
        if (failure === 'network') await route.abort('failed');
        else await route.fulfill({ status: 503, json: { error: '오래된 목록 오류' } });
      });
      try {
        await open(page);
        await save(page, '목록 경합');
        release();
        await page.unrouteAll({ behavior: 'wait' });
        await expect(page.locator('.baseline-panel [role="alert"]')).toHaveCount(0);
        await expect(page.locator('.baseline-panel > h2')).toHaveText('목록 경합');
        await expect(picker(page).locator('option')).toHaveCount(2);
      } finally {
        release();
      }
    },
  );

test(
  '전송 전 용량 거절 뒤 보드를 줄이면 같은 이름으로 최신 기준선을 저장한다',
  { tag: '@scenario-C446' },
  async ({ page, request }) => {
    await write(request, largeBaselineBoard());
    await page.goto('/workspace/schedule-test');
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await page.locator('.baseline-disclosure > summary').click();
    await name(page).pressSequentially('동일 이름 재시도');
    await button(page, '기준선 저장').click();
    await expect(page.locator('.baseline-panel [role="alert"]')).toContainText('2MB');
    await write(request, baselineBoard());
    await expect(page.locator('.wbs-row')).toHaveCount(1, { timeout: 15000 });
    await button(page, '기준선 저장').click();
    await expect(page.locator('.baseline-panel > h2')).toHaveText('동일 이름 재시도');
    const record = await selected(request, page);
    expect(record.data.tasks).toHaveLength(1);
    expect(record.data.tasks[0].title).toBe('업무 A');
    expect(record.data.sourceRevision).toBe((await state(request)).revision);
  },
);
