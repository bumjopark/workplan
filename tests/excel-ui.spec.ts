import { test, expect, type Page } from './scheduleFixtures';
import ExcelJS from 'exceljs';
import { auditBoard } from './coreAuditFixtures';
import { calculateSchedule, createMovePlan } from '../src/scheduling';
import { personTaskDates, withoutAssignment } from '../src/types';
import { state, write } from './rangeTestHelpers';

async function exportFile(page: Page, path: string) {
  await page.getByRole('button', { name: '내보내기', exact: true }).click();
  const choices = await page.locator('.export-wrap .dropdown button').allTextContents();
  expect(choices[0]).toContain('엑셀');
  expect(choices[1]).toContain('CSV');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: /일정 엑셀 다운로드/ }).click();
  const download = await pending;
  await download.saveAs(path);
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path);
  await expect(page.getByRole('button', { name: '내보내기', exact: true })).toHaveAttribute('aria-busy', 'false');
  return { book, download };
}

test(
  '엑셀 버튼·전체 데이터·분할 일정·다운로드 파일·CSV와 JSON 유지',
  { tag: '@scenario-C057' },
  async ({ page, request }, info) => {
    let data = createMovePlan(auditBoard(), 'demo-4', ['backend'])('2026-09-23');
    data = {
      ...data,
      name: '출시 / 협업:일정',
      tasks: [
        ...data.tasks,
        {
          ...withoutAssignment(data.tasks[0]),
          id: 'pending',
          title: '미배정 메모',
          notes: '=HYPERLINK("https://example.com")',
        },
      ],
    };
    data.reservedTimes = [
      { id: 'reserve', personId: 'design', start: '2026-10-13', end: '2026-10-15', label: '여유 시간' },
    ];
    data.leaves = ['frontend', 'backend'].map(personId => ({
      id: `leave-${personId}`,
      personId,
      start: '2026-10-13',
      end: '2026-10-13',
      label: '연차',
    }));
    await write(request, data);
    const before = await state(request);
    const errors: string[] = [],
      workerRequests: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      if (r.url().includes('excelExport.worker')) workerRequests.push(r.url());
    });
    await page.clock.setFixedTime(new Date('2026-09-21T12:00:00'));
    await page.goto('/workspace/schedule-test');
    await expect(page.locator('.task-row')).toHaveCount(10);
    expect(workerRequests).toHaveLength(0);
    await page.getByLabel('업무 검색', { exact: true }).fill('미배정');
    const { book, download } = await exportFile(page, info.outputPath('workspace.xlsx'));
    expect(download.suggestedFilename()).toBe('출시 _ 협업_일정_일정_2026-09-21.xlsx');
    expect(workerRequests).toHaveLength(1);
    const chart = book.getWorksheet('일정표')!;
    const reservedDates: string[] = [];
    const reservation = [...Array(chart.rowCount)]
      .map((_, i) => chart.getRow(i + 1))
      .find(r => r.getCell(1).value === '비워 두기' && r.getCell(4).value === '디자인')!;
    expect(reservation).toBeTruthy();
    for (let col = 9; col <= chart.columnCount; col++) {
      const cell = reservation.getCell(col);
      if (cell.fill?.type === 'pattern' && cell.fill.pattern === 'lightUp') {
        expect(cell.fill.fgColor?.argb).toBe('FFD19B62');
        reservedDates.push((chart.getCell(6, col).value as Date).toISOString().slice(0, 10));
      }
    }
    expect(reservedDates).toEqual(['2026-10-13', '2026-10-14', '2026-10-15']);
    const vacationCol = [...Array(chart.columnCount - 8)]
      .map((_, i) => i + 9)
      .find(col => (chart.getCell(6, col).value as Date).toISOString().slice(0, 10) === '2026-10-13')!;
    for (const person of data.people.filter(p => p.id !== 'design')) {
      const row = [...Array(chart.rowCount)]
        .map((_, i) => chart.getRow(i + 1))
        .find(r => r.getCell(1).value === '휴가' && r.getCell(4).value === person.name)!;
      expect(row.getCell(vacationCol).fill).toMatchObject({
        pattern: 'solid',
        fgColor: { argb: `FF${person.color.slice(1).toUpperCase()}` },
      });
    }
    const details = book.getWorksheet('업무 목록')!;
    const expected = calculateSchedule(data);
    for (const task of data.tasks)
      for (const person of data.people.filter(p => task.assigneeIds.includes(p.id))) {
        const row = [...Array(details.rowCount)]
          .map((_, i) => details.getRow(i + 1))
          .find(r => r.getCell(4).value === task.title && r.getCell(6).value === person.name)!;
        expect(row.getCell(12).value).toBe(personTaskDates(task, expected[task.id], person.id).join(', '));
      }
    const pendingRow = [...Array(details.rowCount)]
      .map((_, i) => details.getRow(i + 1))
      .find(r => r.getCell(4).value === '미배정 메모')!;
    expect(pendingRow.getCell(11).value).toBe('=HYPERLINK("https://example.com")');
    expect((await state(request)).revision).toBe(before.revision);
    expect((await state(request)).data).toEqual(before.data);
    await page.getByRole('button', { name: '내보내기', exact: true }).click();
    await expect(page.getByRole('button', { name: /일정 CSV 다운로드/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /전체 데이터 백업/ })).toBeVisible();
    expect(errors).toEqual([]);
  },
);

test('엑셀 생성 코드 로딩 실패 시 안내하고 다시 다운로드할 수 있음', { tag: '@scenario-C058' }, async ({ page }) => {
  await page.goto('/workspace/schedule-test');
  await expect(page.locator('.task-row').first()).toBeVisible();
  await page.route('**/excelExport.worker-*.js', route => route.abort());
  await page.getByRole('button', { name: '내보내기', exact: true }).click();
  await page.getByRole('button', { name: /일정 엑셀 다운로드/ }).click();
  await expect(page.getByRole('alert')).toContainText('엑셀 파일을 만들지 못했어요');
  await expect(page.getByRole('button', { name: '내보내기', exact: true })).toHaveAttribute('aria-busy', 'false');
  await page.unroute('**/excelExport.worker-*.js');
  await exportFile(page, test.info().outputPath('retried.xlsx'));
});

test(
  '공유받은 읽기 전용 방문자도 같은 엑셀 일정표를 다운로드',
  { tag: '@scenario-C059' },
  async ({ page, browser, baseURL }, info) => {
    await page.goto('/workspace/schedule-test');
    await page.getByRole('button', { name: '공유', exact: true }).click();
    const create = page.getByRole('button', { name: '공유 링크 만들기', exact: true });
    if (await create.isVisible()) await create.click();
    const link = await page.getByLabel('공유 링크', { exact: true }).inputValue();
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const viewer = await context.newPage();
      await viewer.goto(link);
      await expect(viewer.getByText('읽기 전용', { exact: true })).toBeVisible();
      const { book } = await exportFile(viewer, info.outputPath('shared.xlsx'));
      expect(book.worksheets[0].name).toBe('일정표');
    } finally {
      await context.close();
    }
  },
);
