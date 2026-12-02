import { effortTotals, outline, type ProjectDocument } from './projectDocuments';
import type { Row, Worksheet } from 'exceljs';
import { saveFile, XLSX_TYPE } from './download';

function wrappedRowHeight(row: Row, sheet: Worksheet, minimum = 28) {
  let lines = 1;
  row.eachCell((cell, column) => {
    const width = Math.max(8, (sheet.getColumn(column).width ?? 17) - 2);
    const count = String(cell.value ?? '')
      .split('\n')
      .reduce(
        (sum, line) =>
          sum +
          Math.max(1, Math.ceil(Array.from(line).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 2 : 1), 0) / width)),
        0,
      );
    lines = Math.max(lines, count);
  });
  return Math.min(409, Math.max(minimum, lines * 14));
}

export async function exportDocument(record: ProjectDocument) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const { data } = record;
  const sheet = book.addWorksheet(data.kind === 'wbs' ? 'WBS' : '공수계획');
  const columns =
    data.kind === 'wbs'
      ? [
          '번호',
          '업무 / 산출물',
          '참여자 / 역할',
          '목표 시작 (참고)',
          '목표 종료 (참고)',
          '예정 작업일 (공수 아님)',
          '메모',
        ]
      : ['항목 / 인력', '역할', ...data.months, '합계 (M/M)', '메모'];
  sheet.columns = columns.map((_, i) => ({
    width: i === 1 || (data.kind === 'effort' && i === 0) ? 32 : i === columns.length - 1 ? 42 : 17,
  }));
  sheet.addRow([data.title]);
  sheet.mergeCells(1, 1, 1, columns.length);
  sheet.addRow([
    `${record.status === 'final' ? '확정본' : '작성 중'} · 저장 시각 ${record.updatedAt} · ${data.kind === 'effort' ? `1 M/M = ${data.hoursPerMonth}시간 (이 문서의 환산 기준) · 빈칸: 미정` : '범위 문서 · 상세 정의는 WBS 정의서 시트 · 작업일을 공수로 합산하지 않음'}`,
  ]);
  sheet.mergeCells(2, 1, 2, columns.length);
  sheet.addRow([data.note]);
  sheet.mergeCells(3, 1, 3, columns.length);
  sheet.addRow(columns);
  if (data.kind === 'wbs') {
    const dictionary = book.addWorksheet('WBS 정의서');
    dictionary.columns = [12, 35, 22, 45, 50, 50].map(width => ({ width }));
    dictionary.addRow([data.title]);
    dictionary.mergeCells(1, 1, 1, 6);
    dictionary.addRow(['번호', '업무 / 산출물', '책임 담당', '산출물', '완료 기준', '범위 · 제외 사항 · 메모']);
    for (const { row, depth, number } of outline(data.rows)) {
      sheet.addRow([number, '  '.repeat(depth) + row.title, row.role, row.start, row.end, row.days ?? '', row.notes]);
      dictionary.addRow([number, row.title, row.owner || '', row.deliverable || '', row.acceptance || '', row.notes]);
    }
    dictionary.eachRow((row, index) => {
      row.height = index < 3 ? 30 : wrappedRowHeight(row, dictionary, 50);
      row.eachCell({ includeEmpty: true }, cell => {
        cell.font = { name: '맑은 고딕', size: 10, bold: index < 3 };
        cell.alignment = { vertical: 'top', wrapText: true };
        if (index < 3) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF1E5' } };
      });
    });
    dictionary.views = [{ state: 'frozen', xSplit: 2, ySplit: 2 }];
    dictionary.pageSetup = {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:2',
    };
  } else {
    for (const row of data.rows) {
      const values = data.months.map(m => (row.values[m] === undefined ? null : row.values[m] / 1000));
      const missing = data.months.filter(m => row.values[m] === undefined);
      const total = data.months.reduce((sum, m) => sum + (row.values[m] ?? 0), 0) / 1000;
      sheet.addRow([
        row.title,
        row.role,
        ...values,
        total,
        [row.notes, missing.length ? `미정 ${missing.length}칸 제외: ${missing.join(', ')}` : '']
          .filter(Boolean)
          .join('\n'),
      ]);
    }
    const sums = data.months.map(month => data.rows.reduce((sum, r) => sum + (r.values[month] ?? 0), 0) / 1000);
    const total = effortTotals(data);
    sheet.addRow([
      '입력 공수 합계',
      '',
      ...sums,
      total.milli / 1000,
      total.missing ? `미정 ${total.missing}칸을 제외한 합계` : '',
    ]);
  }
  sheet.eachRow((row, n) => {
    row.height = n === 1 ? 34 : 28;
    if (n > 4) row.height = wrappedRowHeight(row, sheet);
    row.eachCell({ includeEmpty: true }, cell => {
      // ExcelJS string cells remain literal even when they begin with '='.
      cell.font = {
        name: '맑은 고딕',
        size: n === 1 ? 17 : 10,
        bold: n === 1 || n === 4,
        color: { argb: n === 1 ? 'FFFFFFFF' : 'FF243C32' },
      };
      cell.alignment = { vertical: 'middle', wrapText: true };
      if (n === 1 || n === 4)
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: n === 1 ? 'FF34785C' : 'FFEAF1E5' } };
      if (typeof cell.value === 'number' && data.kind === 'effort') cell.numFmt = '0.000';
    });
  });
  sheet.views = [{ state: 'frozen', xSplit: data.kind === 'wbs' ? 2 : 1, ySplit: 4 }];
  sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:4' };
  const buffer = await book.xlsx.writeBuffer();
  saveFile(
    `${Array.from(data.title).slice(0, 60).join('')}_${record.status === 'final' ? '확정본' : '초안'}_${record.updatedAt.replace(/[^0-9]/g, '').slice(0, 14)}.xlsx`,
    new Uint8Array(buffer),
    XLSX_TYPE,
  );
}
