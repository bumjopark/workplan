import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';

test(
  '체험 엑셀 다운로드: 서버 요청 없이 색상 일정표를 내보내고 계속 편집',
  { tag: '@scenario-C057' },
  async ({ page }, info) => {
    const api: string[] = [],
      errors: string[] = [];
    page.on('request', r => {
      if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
    });
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-09-21T12:00:00'));
    await page.goto('/demo');
    await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
    await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
    await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '담당자 일정 조정', exact: true });
    await dialog.getByRole('checkbox', { name: '디자인 일정 조정', exact: true }).check();
    await dialog.getByRole('checkbox', { name: '프론트엔드 일정 조정', exact: true }).uncheck();
    await dialog.getByRole('checkbox', { name: '백엔드 일정 조정', exact: true }).uncheck();
    await dialog.getByLabel('비워둘 시작일').fill('2026-09-29');
    await dialog.getByLabel('비워둘 종료일').fill('2026-10-01');
    await dialog.getByRole('button', { name: '비워 두기 저장', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.locator('.reserved-cell')).toHaveCount(1);
    await expect(page.locator('.task-row[data-task-id="demo-1"] .reserved-cell')).toHaveAttribute(
      'data-person',
      'design',
    );
    await page.locator('.vacation-day[data-date="2026-09-29"]').click();
    await page.getByRole('checkbox', { name: '프론트엔드', exact: true }).check();
    await page.getByRole('checkbox', { name: '백엔드', exact: true }).check();
    await page.getByRole('button', { name: '적용', exact: true }).click();
    const vacationDay = page.locator('.vacation-day[data-date="2026-09-29"]');
    await expect(vacationDay.locator('.vacation-chip:not(.reserved-chip)')).toHaveCount(2);
    const webColors = await vacationDay
      .locator('.vacation-chip:not(.reserved-chip)')
      .evaluateAll(chips =>
        chips.map(chip => ({ name: chip.textContent, color: getComputedStyle(chip).backgroundColor })),
      );
    await page.getByRole('button', { name: '내보내기', exact: true }).click();
    await page.screenshot({ path: info.outputPath('excel-menu.png') });
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: /일정 엑셀 다운로드/ }).click();
    const file = info.outputPath('demo.xlsx');
    await (await pending).saveAs(file);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file);
    expect(book.worksheets.map(s => s.name)).toEqual(['일정표', '업무 목록', '휴가·휴무']);
    expect(book.getWorksheet('업무 목록')!.rowCount).toBe(22);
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
    expect(reservedDates).toEqual(['2026-09-29', '2026-09-30', '2026-10-01']);
    const interruptedTasks: string[] = [];
    for (let row = 9; row <= chart.rowCount; row++) {
      const line = chart.getRow(row);
      if (line.getCell(1).value === '비워 두기') continue;
      if (
        Array.from({ length: chart.columnCount - 8 }, (_, i) => line.getCell(i + 9).fill as ExcelJS.FillPattern).some(
          fill => fill?.pattern === 'lightUp',
        )
      ) {
        interruptedTasks.push(`${line.getCell(3).value}/${line.getCell(4).value}`);
      }
    }
    expect(interruptedTasks).toEqual(['사용자 흐름 설계/디자인']);
    const vacationCol = [...Array(chart.columnCount - 8)]
      .map((_, i) => i + 9)
      .find(col => (chart.getCell(6, col).value as Date).toISOString().slice(0, 10) === '2026-09-29')!;
    for (const web of webColors) {
      const row = [...Array(chart.rowCount)]
        .map((_, i) => chart.getRow(i + 1))
        .find(r => r.getCell(1).value === '휴가' && r.getCell(4).value === web.name)!;
      const rgb = web.color
        .match(/\d+/g)!
        .slice(0, 3)
        .map(v => Number(v).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
      expect(row.getCell(vacationCol).fill).toMatchObject({ pattern: 'solid', fgColor: { argb: `FF${rgb}` } });
      expect(row.getCell(vacationCol).value).toBe('휴가');
    }
    await page.locator('.task-row[data-task-id="demo-1"] .task-progress').click();
    await page.getByRole('button', { name: '100%', exact: true }).click();
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(page.locator('.task-row[data-task-id="demo-1"] .task-progress')).toContainText('100%');
    expect(api).toEqual([]);
    expect(errors).toEqual([]);
  },
);
