import { test, expect, type Page } from '../tests/scheduleFixtures';
import { state, write } from '../tests/rangeTestHelpers';
import { mixedKnownWorkloadBoard, workloadBoard } from '../tests/workloadFixture';
import { hierarchyTask } from '../tests/hierarchyFixture';
import ExcelJS from 'exceljs';

const tab = (page: Page) => page.getByRole('tab', { name: '인력·공수', exact: true });
const b = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const unit = (page: Page) => page.getByLabel('인력·공수 단위', { exact: true });
const period = (page: Page) => page.getByLabel('인력·공수 기간', { exact: true });
const cell = (page: Page, id: string, column = '2026-10') =>
  page.locator(`[data-workload-id="${id}"] [data-column="${column}"]`);
async function open(page: Page) {
  await page.goto('/workspace/schedule-test');
  await expect(tab(page)).toBeVisible();
}
async function settings(page: Page) {
  await page.getByRole('tab', { name: '일정', exact: true }).click();
  await b(page, '일정표 메뉴').click();
  await b(page, '프로젝트 설정').click();
}
const hours = (page: Page) => page.getByLabel('월 환산 시간 (1 M/M)', { exact: true });

test.beforeEach(async ({ request }) => {
  await write(request, workloadBoard());
});

test(
  '미정 월의 확인된 값은 두 보기와 다운로드한 엑셀에 0.500·1.000으로 남는다',
  { tag: '@scenario-C414' },
  async ({ page, request }, info) => {
    await write(request, mixedKnownWorkloadBoard());
    await open(page);
    await tab(page).click();
    await unit(page).selectOption('monthly');
    await expect(cell(page, 'p')).toHaveText('미정확인된 0.500');
    await expect(page.locator('.workload-monthly-total')).toContainText('1.000 M/M');
    await page.screenshot({ path: info.outputPath('mixed-monthly-people.png') });
    await page.getByLabel('인력·공수 보기').selectOption('tasks');
    await expect(cell(page, 'full')).toHaveText('0.500');
    await expect(cell(page, 'unknown')).toHaveText('미정확인된 0.000');
    await expect(cell(page, 'summary')).toHaveText('1.000미정 1칸');
    await expect(page.locator('.workload-monthly-total')).toContainText('1.000 M/M');
    await page.screenshot({ path: info.outputPath('mixed-monthly-tasks.png') });
    const download = page.waitForEvent('download');
    await b(page, '인력·공수 엑셀 다운로드').click();
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile((await (await download).path())!);
    expect(book.getWorksheet('사람별')!.getCell('C5').value).toBe('미정');
    const note = book.getWorksheet('사람별')!.getCell('C5').note;
    expect(typeof note === 'string' ? note : note?.texts?.map(t => t.text).join('')).toBe('확인된 값 0.5, 미정 1칸');
    expect(book.getWorksheet('사람별')!.getCell('D5').value).toBe(0.5);
    expect(book.getWorksheet('사람별')!.getCell('D6').value).toBe(0.5);
    expect(book.getWorksheet('업무별')!.getCell('D5').value).toBe(1);
  },
);

for (const failure of ['503', 'network'])
  test(
    `투입량 ${failure} 저장 실패는 입력과 이유를 남기고 재시도된다`,
    { tag: '@scenario-C415' },
    async ({ page, request }) => {
      await open(page);
      await tab(page).click();
      const before = await state(request);
      const rate = page.getByLabel('전체 배정 민수 투입률', { exact: true });
      const dailyHours = page.getByLabel('하루 근무 시간', { exact: true });
      await rate.press('ControlOrMeta+A');
      await rate.pressSequentially('50');
      await dailyHours.press('ControlOrMeta+A');
      await dailyHours.pressSequentially('6');
      let release!: () => void;
      const held = new Promise<void>(resolve => {
        release = resolve;
      });
      let reached = false,
        fail = true;
      await page.route('**/api/state?*', async route => {
        if (route.request().method() !== 'PUT' || !fail) return route.continue();
        reached = true;
        await held;
        if (failure === '503')
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ detail: '검사용 저장 장애' }),
          });
        else await route.abort('failed');
      });
      try {
        await b(page, '투입량 저장').click();
        await expect.poll(() => reached).toBe(true);
        await expect(rate).toHaveValue('50');
        await expect(dailyHours).toHaveValue('6');
      } finally {
        release();
      }
      await expect(page.locator('.workload-person').getByRole('alert')).toContainText('저장하지 못했어요');
      await expect(rate).toHaveValue('50');
      await expect(dailyHours).toHaveValue('6');
      expect((await state(request)).data).toEqual(before.data);
      fail = false;
      await b(page, '투입량 저장').click();
      await expect(b(page, '투입량 저장')).toBeDisabled();
      const after = await state(request);
      expect(after.data.tasks.find(t => t.id === 'full')!.load).toEqual({ p: 50 });
      expect(after.data.people.find(p => p.id === 'p')!.dailyMinutes).toBe(360);
      expect(after.schedule).toEqual(before.schedule);
    },
  );

test(
  '통합 탭의 단위·기간·보기는 저장 없이 전환되고 단위만 브라우저에 남는다',
  { tag: '@scenario-C399' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page);
    await expect(page.getByRole('tab')).toHaveText(['일정', 'WBS', '인력·공수']);
    await tab(page).click();
    await expect(unit(page)).toHaveValue('daily');
    await expect(period(page)).toHaveValue('fortnight');
    await unit(page).selectOption('monthly');
    await expect(period(page)).toHaveValue('project');
    await expect(period(page).locator('option')).toHaveText(['월', '분기', '프로젝트 전체']);
    await expect(cell(page, 'p')).toHaveText('1.000');
    await expect(cell(page, 'q')).toHaveText('0.500');
    await page.getByLabel('인력·공수 보기').selectOption('tasks');
    await expect(cell(page, 'summary')).toHaveText('1.500');
    await expect(cell(page, 'milestone')).toHaveText('0.000');
    await b(page, '개발 묶음 접기').click();
    await expect(cell(page, 'full')).toHaveCount(0);
    await b(page, '개발 묶음 펼치기').click();
    await period(page).selectOption('quarter');
    await expect(page.locator('.workload-period')).toContainText('2026-10-01 ~ 2026-12-31');
    await b(page, '다음 분기').click();
    await expect(page.locator('.workload-period')).toContainText('2027-01-01 ~ 2027-03-31');
    await page.reload();
    await tab(page).click();
    await expect(unit(page)).toHaveValue('monthly');
    await expect(period(page)).toHaveValue('project');
    const after = await state(request);
    expect(after.data).toEqual(before.data);
    expect(after.schedule).toEqual(before.schedule);
    expect(after.revision).toBe(before.revision);
    expect(after.data).not.toHaveProperty('hoursPerMonth');
  },
);

test(
  '환산 시간은 직접 바꾸기 전 저장하지 않고 200시간 저장·되돌리기는 날짜를 보존한다',
  { tag: '@scenario-C400' },
  async ({ page, request }) => {
    await open(page);
    const before = await state(request);
    await settings(page);
    await expect(hours(page)).toHaveValue('160');
    await page.getByLabel('프로젝트 이름', { exact: true }).press('End');
    await page.keyboard.type(' v2');
    await b(page, '설정 저장').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await state(request)).data).not.toHaveProperty('hoursPerMonth');
    await settings(page);
    await hours(page).press('ControlOrMeta+A');
    await hours(page).pressSequentially('200');
    await b(page, '설정 저장').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await tab(page).click();
    await unit(page).selectOption('monthly');
    await expect(cell(page, 'p')).toHaveText('0.800');
    await expect(page.locator('.workload-conversion')).toHaveText('1 M/M = 200시간');
    expect((await state(request)).schedule).toEqual(before.schedule);
    // A new change on this tab keeps the board undo available.
    await page.getByLabel('전체 배정 민수 투입률').fill('50');
    await b(page, '투입량 저장').click();
    await expect(cell(page, 'p')).toHaveText('0.400');
    await page.locator('.toast').getByRole('button', { name: '되돌리기', exact: true }).click();
    await expect(cell(page, 'p')).toHaveText('0.800');
  },
);

for (const same of [true, false])
  test(
    `설정의 실제 원격 저장 충돌은 환산 값을 보존한다 같은 값 영역 ${same}`,
    { tag: '@scenario-C401' },
    async ({ page, request }) => {
      await open(page);
      await settings(page);
      await hours(page).fill('200');
      const remote = (await state(request)).data;
      if (same) remote.hoursPerMonth = 180;
      else remote.tasks[1].notes = '동료의 메모';
      await write(request, remote);
      await b(page, '설정 저장').click();
      await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
      await b(page, '최신 일정에서 다시 검토').click();
      if (same) {
        await expect(page.getByRole('dialog')).toContainText('월 환산 시간을 다른 사람도 바꿨어요');
        expect((await state(request)).data.hoursPerMonth).toBe(180);
      } else {
        await b(page, '초안 적용').click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        const saved = await state(request);
        expect(saved.data.hoursPerMonth).toBe(200);
        expect(saved.data.tasks[1].notes).toBe('동료의 메모');
      }
    },
  );

for (const failure of ['503', 'network'])
  test(
    `설정 환산 시간 ${failure} 실패와 잘못된 값은 입력을 유지한다`,
    { tag: '@scenario-C402' },
    async ({ page, request }) => {
      await open(page);
      await settings(page);
      await hours(page).fill('0');
      await b(page, '설정 저장').click();
      await expect(hours(page)).toHaveValue('0');
      expect((await state(request)).data).not.toHaveProperty('hoursPerMonth');
      await hours(page).fill('200');
      let fail = true;
      await page.route('**/api/state?*', route =>
        route.request().method() === 'PUT' && fail
          ? failure === '503'
            ? route.fulfill({
                status: 503,
                contentType: 'application/json',
                body: JSON.stringify({ detail: '잠시 후 다시 시도해 주세요.' }),
              })
            : route.abort('failed')
          : route.continue(),
      );
      await b(page, '설정 저장').click();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(hours(page)).toHaveValue('200');
      fail = false;
      await b(page, '설정 저장').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect((await state(request)).data.hoursPerMonth).toBe(200);
    },
  );

test(
  '공유 방문자와 편집자는 인력·공수 문서를 요청하지 않고 편집 권한만 다르다',
  { tag: '@scenario-C403' },
  async ({ request, browser, baseURL }) => {
    const share = await (await request.post('/api/workspaces/schedule-test/share', { data: {} })).json();
    expect(
      (await request.put('/api/workspaces/schedule-test/editor-password', { data: { password: 'Team26!!' } })).ok(),
    ).toBeTruthy();
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const guest = await context.newPage(),
        documents: string[] = [];
      guest.on('request', r => {
        if (r.url().includes('/documents')) documents.push(r.url());
      });
      await guest.goto(share.url);
      await tab(guest).click();
      await unit(guest).selectOption('monthly');
      await expect(cell(guest, 'p')).toHaveText('1.000');
      await expect(guest.locator('.legacy-documents')).toHaveCount(0);
      await expect(guest.getByLabel('하루 근무 시간')).toHaveCount(0);
      await guest.getByLabel('워크스페이스 편집 비밀번호', { exact: true }).fill('Team26!!');
      await b(guest, '편집 시작').click();
      await expect(guest.getByText('이 브라우저에서 편집 가능', { exact: true })).toBeVisible();
      await tab(guest).click();
      await unit(guest).selectOption('monthly');
      await guest.getByLabel('전체 배정 민수 투입률').fill('50');
      await b(guest, '투입량 저장').click();
      await expect(cell(guest, 'p')).toHaveText('0.500');
      expect(documents).toEqual([]);
    } finally {
      await context.close();
    }
  },
);

test(
  '미정은 화면과 엑셀에 남고 투입률을 정하면 월별 숫자가 된다',
  { tag: '@scenario-C404' },
  async ({ page, request }) => {
    const board = workloadBoard();
    board.allowOverlap = true;
    delete board.tasks[1].load;
    board.tasks.push(
      hierarchyTask('extra', {
        title: '겹친 업무',
        parentId: 'summary',
        assigneeIds: ['p'],
        duration: 1,
        earliestStart: '2026-10-01',
      }),
    );
    await write(request, board);
    await open(page);
    await tab(page).click();
    await unit(page).selectOption('monthly');
    await expect(cell(page, 'p')).toHaveText('미정확인된 0.950');
    await expect(page.locator('.workload-monthly-total')).toContainText('1.450 M/M');
    const download = page.waitForEvent('download');
    await b(page, '인력·공수 엑셀 다운로드').click();
    const file = await download;
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile((await file.path())!);
    expect(book.worksheets.map(s => s.name)).toEqual(['사람별', '업무별']);
    expect(book.getWorksheet('사람별')!.getCell('C5').value).toBe('미정');
    expect(book.getWorksheet('사람별')!.getCell('C6').value).toBe(0.5);
    await page.getByLabel('전체 배정 민수 투입률').fill('50');
    await page.getByLabel('겹친 업무 민수 투입률').fill('50');
    await b(page, '투입량 저장').click();
    await expect(cell(page, 'p')).toHaveText('0.525');
  },
);

test(
  '환산 설정의 실제 키 입력·중간 커서와 한글 조합을 유지한다',
  { tag: '@scenario-C406' },
  async ({ page, browserName }) => {
    await open(page);
    await settings(page);
    const name = page.getByLabel('프로젝트 이름', { exact: true });
    await name.fill('abc');
    await name.press('Home');
    await name.press('ArrowRight');
    await name.pressSequentially('xy');
    await expect(name).toHaveValue('axybc');
    expect(await name.evaluate((e: HTMLInputElement) => e.selectionStart)).toBe(3);
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      await name.press('ControlOrMeta+A');
      for (const text of ['ㅅ', '서', '설'])
        await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await cdp.send('Input.insertText', { text: '설' });
      await expect(name).toHaveValue('설');
      await cdp.detach();
    }
    await hours(page).press('ControlOrMeta+A');
    await hours(page).pressSequentially('200');
    await hours(page).press('ArrowUp');
    await expect(hours(page)).toHaveValue('201');
    await b(page, '설정 저장').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  },
);

for (const empty of [false, true])
  test(
    `월별 프로젝트 전체는 빈 일정과 36개월 경계를 처리한다 무배정 ${empty}`,
    { tag: '@scenario-C407' },
    async ({ page, request }) => {
      const board = workloadBoard();
      board.startDate = '2025-01-01';
      board.tasks = empty
        ? []
        : [
            hierarchyTask('first', { assigneeIds: ['p'], duration: 1, earliestStart: '2026-10-01' }),
            hierarchyTask('last', { assigneeIds: ['q'], duration: 1, earliestStart: '2029-10-01' }),
          ];
      await write(request, board);
      await open(page);
      await tab(page).click();
      await unit(page).selectOption('monthly');
      await expect(period(page)).toHaveValue('project');
      if (empty) {
        await expect(page.locator('.workload-period')).toContainText('2025-01-01 ~ 2025-01-31');
        await expect(cell(page, 'p', '2025-01')).toHaveText('0.000');
        await expect(b(page, '다음 36개월')).toBeDisabled();
      } else {
        await expect(page.locator('.workload-period')).toContainText('2026-10-01 ~ 2029-09-30');
        await expect(cell(page, 'p')).toHaveText('0.050');
        await expect(page.locator('[data-workload-id="p"] [data-column]')).toHaveCount(36);
        await b(page, '다음 36개월').click();
        await expect(cell(page, 'q', '2029-10')).toHaveText('0.050');
        await expect(page.locator('[data-workload-id="q"] [data-column]')).toHaveCount(1);
        await b(page, '이전 36개월').click();
        await expect(cell(page, 'p')).toHaveText('0.050');
      }
    },
  );

test(
  '일정 유지 휴가는 일별 초과와 월별 환산 양쪽에 남는다',
  { tag: '@scenario-C408' },
  async ({ page, request }, info) => {
    const board = workloadBoard();
    board.leaves = [
      { id: 'l', personId: 'p', start: '2026-10-01', end: '2026-10-01', label: '교육', reschedule: false },
    ];
    await write(request, board);
    await open(page);
    await tab(page).click();
    await expect(b(page, '민수 2026-10-01 8시간 배정, 0시간 가능, 초과')).toHaveClass(/load-over/);
    await unit(page).selectOption('monthly');
    await expect(cell(page, 'p')).toHaveText('1.000');
    await page.screenshot({ path: info.outputPath('monthly-people.png') });
    await page.getByLabel('인력·공수 보기').selectOption('tasks');
    await expect(cell(page, 'summary')).toHaveText('1.500');
    await page.screenshot({ path: info.outputPath('monthly-tasks.png') });
  },
);
