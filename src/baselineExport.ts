import type { BaselineComparison, BaselineData } from './baselines';
import { baselineMonth, differenceMM, formatMilliMM, milliMM } from './baselines';
import { statusLabels } from './taskHierarchy';
import { saveFile, XLSX_TYPE } from './download';

// Local time in the sheet's own date style; the stored ISO value is UTC. ICU locale output varies by runtime.
const localTime = (iso: string) => {
  const date = new Date(iso),
    two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
};

export async function baselineWorkbook(data: BaselineData, comparison?: BaselineComparison) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  book.creator = '모아';
  book.created = new Date(data.capturedAt);
  const table = (name: string, headers: string[], values: (string | number | null)[][], hours = data.hoursPerMonth) => {
    const sheet = book.addWorksheet(name);
    sheet.addRow([data.title]);
    sheet.mergeCells(1, 1, 1, Math.max(1, headers.length));
    sheet.addRow([`저장 시각 ${localTime(data.capturedAt)} · 1 M/M = ${hours}시간`]);
    sheet.mergeCells(2, 1, 2, Math.max(1, headers.length));
    sheet.addRow(headers);
    for (const row of values) sheet.addRow(row);
    sheet.columns.forEach((column, i) => {
      column.width = i === 1 ? 32 : 19;
    });
    sheet.eachRow((row, index) => {
      row.height = index <= 3 ? 30 : 42;
      row.eachCell({ includeEmpty: true }, cell => {
        cell.font = { name: '맑은 고딕', size: 10, bold: index <= 3 };
        cell.alignment = { vertical: 'top', wrapText: true };
        if (index <= 3) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF1E5' } };
      });
    });
    sheet.views = [{ state: 'frozen', xSplit: 1, ySplit: 3 }];
    sheet.pageSetup = {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:3',
    };
    return sheet;
  };
  const wbs = table(
    '기준선 WBS',
    [
      '번호',
      '업무명',
      '상위',
      '카테고리',
      '마일스톤',
      '상태',
      '진행률',
      '시작',
      '종료',
      '근무일',
      '담당자',
      '책임',
      '산출물',
      '완료 기준',
    ],
    data.tasks.map(task => [
      task.number,
      task.title,
      task.parentNumber,
      task.category,
      task.milestone ? '마일스톤' : '',
      statusLabels[task.status],
      task.progress / 100,
      task.start,
      task.end,
      task.days,
      task.role,
      task.owner,
      task.deliverable,
      task.acceptance,
    ]),
  );
  data.tasks.forEach((_task, index) => {
    wbs.getCell(index + 4, 7).numFmt = '0%';
  });
  for (const [name, rows, numbered] of [
    ['사람별 MM', data.rows.filter(row => row.rowKind === 'person'), false],
    ['업무별 MM', data.tasks, true],
  ] as const) {
    const sheet = table(
      name,
      [...(numbered ? ['번호', '업무명'] : ['항목']), ...data.months],
      rows.map(row => [
        ...(numbered ? ['number' in row ? row.number : ''] : []),
        row.title,
        ...data.months.map(month => {
          const value = baselineMonth(row.monthly, month);
          return value.unknown ? '미정' : milliMM(value.minutes, data.hoursPerMonth) / 1000;
        }),
      ]),
    );
    rows.forEach((row, i) =>
      data.months.forEach((month, j) => {
        const cell = sheet.getCell(i + 4, j + (numbered ? 3 : 2)),
          value = baselineMonth(row.monthly, month);
        cell.numFmt = '0.000';
        if (value.unknown) cell.note = `확인된 값 ${milliMM(value.minutes, data.hoursPerMonth) / 1000}`;
      }),
    );
  }
  if (comparison) {
    const sheet = table(
      '현재와 비교',
      [
        '구분',
        '업무명',
        '기준선 시작',
        '현재 시작',
        '시작 이동 (근무일)',
        '기준선 종료',
        '현재 종료',
        '종료 이동 (근무일)',
      ],
      comparison.tasks.map(row => [
        row.change === 'added' ? '기준선 이후 추가' : row.change === 'deleted' ? '기준선 이후 삭제' : '기존 업무',
        row.before?.title ?? row.after!.title,
        row.before?.start ?? '',
        row.after?.start ?? '',
        row.start,
        row.before?.end ?? '',
        row.after?.end ?? '',
        row.end,
      ]),
      comparison.hoursPerMonth,
    );
    if (comparison.originalHours !== comparison.hoursPerMonth)
      sheet.getCell('A2').value =
        `현재 환산 기준 1 M/M = ${comparison.hoursPerMonth}시간 · 기준선 저장 당시 ${comparison.originalHours}시간`;
    comparison.tasks.forEach((_task, index) => {
      for (const column of [5, 8]) sheet.getCell(index + 4, column).numFmt = '+0;-0;0';
    });
    for (const [name, rows, numbered] of [
      ['사람별 M/M 비교', comparison.people, false],
      ['업무별 M/M 비교', comparison.taskMM, true],
    ] as const) {
      sheet.addRow([]);
      sheet.addRow([name]);
      sheet.addRow([...(numbered ? ['번호', '업무명'] : ['항목']), '월', '기준선', '현재', '차이']);
      const first = numbered ? 4 : 3;
      for (const row of rows)
        for (const month of comparison.months) {
          const value = row.months[month],
            difference = differenceMM(value.before, value.after, comparison.hoursPerMonth);
          const added = sheet.addRow([
            ...(numbered ? [row.number ?? ''] : []),
            row.title,
            month,
            value.before.unknown ? '미정' : milliMM(value.before.minutes, comparison.hoursPerMonth) / 1000,
            value.after.unknown ? '미정' : milliMM(value.after.minutes, comparison.hoursPerMonth) / 1000,
            value.unknown ? '미정' : difference / 1000,
          ]);
          for (const column of [first, first + 1]) added.getCell(column).numFmt = '0.000';
          added.getCell(first + 2).numFmt = '+0.000;-0.000;0.000';
          added.height = 42;
          added.eachCell(cell => {
            cell.font = { name: '맑은 고딕', size: 10 };
            cell.alignment = { vertical: 'top', wrapText: true };
          });
          if (value.unknown) added.getCell(first + 2).note = `확인된 차이 ${formatMilliMM(difference, true)}`;
        }
    }
  }
  return book;
}

export async function exportBaseline(data: BaselineData, comparison?: BaselineComparison) {
  const book = await baselineWorkbook(data, comparison),
    buffer = await book.xlsx.writeBuffer();
  saveFile(`${data.title}_기준선${comparison ? '_현재와비교' : ''}.xlsx`, new Uint8Array(buffer), XLSX_TYPE);
}
