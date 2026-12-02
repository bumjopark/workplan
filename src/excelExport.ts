import ExcelJS from 'exceljs';
import { reservationInterruptsWork, taskBars } from './taskBars';
import { loadSuffix, personTaskDates, type Board, type ScheduledTask } from './types';
import { statusLabels, taskRollups, taskTree } from './taskHierarchy';

import { workloadTables, sumWorkload, type WorkloadUnit } from './workloadView';

type Schedule = Record<string, ScheduledTask>;
export type ExcelSnapshot = {
  board: Board;
  schedule: Schedule;
  exportedOn: string;
  kind?: 'schedule' | 'wbs' | 'workload';
  workload?: { unit: WorkloadUnit; from: string; to: string; personId?: string };
};
const INFO_COLUMNS = 8;
const HEADER_ROWS = 7;
const palette = {
  ink: '243C32',
  green: '34785C',
  pale: 'EAF1E5',
  line: 'E1E7E0',
  muted: '66756C',
  holiday: 'ECEFEB',
  white: 'FFFFFF',
};
const fill = (color: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${color}` } });
const reservedFill = (color: string): ExcelJS.Fill => ({
  type: 'pattern',
  pattern: 'lightUp',
  fgColor: { argb: `FF${color}` },
  bgColor: { argb: 'FFFFFFFF' },
});
const font = (color = palette.ink, bold = false, size = 10): Partial<ExcelJS.Font> => ({
  name: '맑은 고딕',
  size,
  bold,
  color: { argb: `FF${color}` },
});
const border: Partial<ExcelJS.Borders> = { bottom: { style: 'hair', color: { argb: `FF${palette.line}` } } };
const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const plus = (date: string, days: number) => {
  const result = utc(date);
  result.setUTCDate(result.getUTCDate() + days);
  return iso(result);
};
const colorOf = (color: string) => (/^#[0-9a-f]{6}$/i.test(color) ? color.slice(1).toUpperCase() : palette.green);
const textColor = (color: string) => {
  const [r, g, b] = [0, 2, 4].map(i => parseInt(color.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 155 ? palette.ink : palette.white;
};
function absenceStyle(cell: ExcelJS.Cell, color: string, reserved: boolean) {
  cell.fill = reserved ? reservedFill(color) : fill(color);
  cell.font = font(reserved ? palette.ink : textColor(color), true, 9);
  cell.alignment = { horizontal: 'center', vertical: 'middle', shrinkToFit: true };
  if (reserved) {
    const edge: Partial<ExcelJS.Border> = { style: 'dashed', color: { argb: `FF${color}` } };
    cell.border = { top: edge, bottom: edge, left: edge, right: edge };
  }
}

function merge(sheet: ExcelJS.Worksheet, row: number, from: number, to: number, value: ExcelJS.CellValue) {
  if (to > from) sheet.mergeCells(row, from, row, to);
  const cell = sheet.getCell(row, from);
  cell.value = value;
  return cell;
}
function baseSheet(book: ExcelJS.Workbook, name: string, widths: number[]) {
  const sheet = book.addWorksheet(name, {
    properties: { defaultRowHeight: 24, tabColor: { argb: `FF${palette.green}` } },
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 },
    },
  });
  sheet.columns = widths.map(width => ({ width, style: { font: font(), alignment: { vertical: 'middle' } } }));
  sheet.headerFooter.oddFooter = '&L모아 · 일정 내보내기&R&P / &N';
  return sheet;
}
function title(sheet: ExcelJS.Worksheet, name: string, subtitle: string, last: number) {
  const heading = merge(sheet, 1, 1, last, name);
  heading.font = font(palette.white, true, 18);
  heading.fill = fill(palette.green);
  heading.alignment = { vertical: 'middle', indent: 1, shrinkToFit: true };
  sheet.getRow(1).height = 39;
  const sub = merge(sheet, 2, 1, last, subtitle);
  sub.font = font(palette.muted, false, 10);
  sub.alignment = { vertical: 'middle', indent: 1 };
  sheet.getRow(2).height = 27;
}
function finish(sheet: ExcelJS.Worksheet, lastColumn: number) {
  sheet.pageSetup.printArea = `A1:${sheet.getColumn(lastColumn).letter}${sheet.rowCount}`;
}

// Export the saved snapshot, never recalculate or modify a plan. Split very long
// timelines into six-month sheets so Excel remains navigable beyond its columns.
function periods({ board, schedule }: ExcelSnapshot) {
  // Registered future holidays do not extend the exported project timeline.
  const ranges = [
    ...Object.values(schedule).map(s => [s.start, s.end]),
    ...board.tasks.filter(t => t.milestone && t.earliestStart).map(t => [t.earliestStart, t.earliestStart]),
    ...board.leaves.map(l => [l.start, l.end]),
    ...(board.reservedTimes ?? []).map(l => [l.start, l.end]),
  ];
  const start = ranges.length ? ranges.reduce((min, r) => (r[0] < min ? r[0] : min), ranges[0][0]) : board.startDate;
  const end = ranges.length ? ranges.reduce((max, r) => (r[1] > max ? r[1] : max), ranges[0][1]) : plus(start, 6);
  const result: string[][] = [];
  for (let from = start; from <= end;) {
    const date = utc(from),
      boundary = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 6, 0));
    const to = iso(boundary) < end ? iso(boundary) : end;
    const dates: string[] = [];
    for (let d = from; d <= to; d = plus(d, 1)) if (![0, 6].includes(utc(d).getUTCDay())) dates.push(d);
    if (dates.length) result.push(dates);
    from = plus(to, 1);
  }
  // A workspace containing only weekend calendar entries still gets a chart.
  if (!result.length) {
    let d = start;
    while ([0, 6].includes(utc(d).getUTCDay())) d = plus(d, 1);
    result.push([d]);
  }
  const absenceRows = new Set([
    ...board.leaves.map(l => `leave:${l.personId}`),
    ...(board.reservedTimes ?? []).map(r => `reserve:${r.personId}`),
  ]).size;
  const rows =
    9 +
    absenceRows +
    board.categories.length +
    board.tasks.reduce((sum, t) => sum + Math.max(1, t.assigneeIds.length), 0);
  if (result.reduce((sum, dates) => sum + rows * (INFO_COLUMNS + dates.length), 0) > 1_000_000) {
    throw new Error('일정표가 너무 커서 엑셀 파일을 만들 수 없어요. 전체 데이터는 CSV로 다운로드해 주세요.');
  }
  return result;
}

function chart(book: ExcelJS.Workbook, snapshot: ExcelSnapshot, dates: string[], name: string) {
  const { board, schedule, exportedOn } = snapshot;
  const last = INFO_COLUMNS + dates.length;
  const tree = taskTree(board),
    treeById = new Map(tree.map(row => [row.task.id, row])),
    rollups = taskRollups(board, schedule);
  const sheet = baseSheet(book, name, [12, 11, 34, 15, 9, 13, 13, 10, ...dates.map(() => 4.5)]);
  sheet.views = [
    {
      state: 'frozen',
      xSplit: INFO_COLUMNS,
      ySplit: HEADER_ROWS,
      topLeftCell: 'I8',
      showGridLines: false,
      zoomScale: 85,
    },
  ];
  sheet.pageSetup.printTitlesRow = `1:${HEADER_ROWS}`;
  sheet.pageSetup.printTitlesColumn = 'A:H';
  title(
    sheet,
    board.name,
    `${dates[0]} ~ ${dates.at(-1)}  ·  전체 ${board.tasks.length}개 업무  ·  내보낸 날짜 ${exportedOn}`,
    last,
  );
  const legend = merge(
    sheet,
    3,
    1,
    last,
    '일정·휴가·비워 두기 = 담당자 색상   ·   상단 채움 = 휴가   ·   빗금 = 비워 두기   ·   회색 = 공통 휴무   ·   주말은 생략',
  );
  legend.font = font(palette.muted, false, 9);
  legend.alignment = { vertical: 'middle', indent: 1 };
  sheet.getRow(3).height = 25;
  sheet.getRow(4).height = 8;
  const headings = ['WBS 번호', '코드', '업무', '담당자', '투입일', '시작일', '종료일', '진행률'];
  headings.forEach((text, i) => {
    sheet.mergeCells(5, i + 1, 7, i + 1);
    const cell = sheet.getCell(5, i + 1);
    cell.value = text;
    cell.fill = fill(palette.pale);
    cell.font = font(palette.ink, true);
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  const holidays = new Map(board.holidays.map(h => [h.date, h.name]));
  let monthStart = 0;
  dates.forEach((date, i) => {
    if (i === dates.length - 1 || dates[i + 1].slice(0, 7) !== date.slice(0, 7)) {
      const cell = merge(
        sheet,
        5,
        INFO_COLUMNS + monthStart + 1,
        INFO_COLUMNS + i + 1,
        `${date.slice(0, 4)}년 ${Number(date.slice(5, 7))}월`,
      );
      cell.fill = fill(palette.pale);
      cell.font = font(palette.green, true);
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      monthStart = i + 1;
    }
    const col = INFO_COLUMNS + i + 1,
      closed = holidays.has(date);
    const day = sheet.getCell(6, col);
    day.value = utc(date);
    day.numFmt = 'd';
    const weekday = sheet.getCell(7, col);
    weekday.value = ['일', '월', '화', '수', '목', '금', '토'][utc(date).getUTCDay()];
    for (const cell of [day, weekday]) {
      cell.font = font(closed ? 'A84646' : palette.muted, date === exportedOn);
      cell.fill = fill(closed ? palette.holiday : 'F7F9F5');
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      if (date === exportedOn) cell.border = { bottom: { style: 'medium', color: { argb: `FF${palette.green}` } } };
    }
    if (closed) day.note = holidays.get(date)!;
  });
  sheet.getRow(5).height = 24;
  sheet.getRow(6).height = 21;
  sheet.getRow(7).height = 18;
  const people = new Map(board.people.map(p => [p.id, p]));
  const absences = [
    ...board.leaves.map(l => ({ ...l, kind: 'leave' })),
    ...(board.reservedTimes ?? []).map(r => ({ ...r, kind: 'reserve', reschedule: true })),
  ];
  merge(sheet, 8, 1, INFO_COLUMNS, '휴가 · 비워 두기');
  sheet.getRow(8).height = 25;
  sheet.getRow(8).font = font(palette.muted, false, 9);
  dates.forEach((date, i) => {
    if (holidays.has(date)) sheet.getCell(8, INFO_COLUMNS + i + 1).fill = fill(palette.holiday);
  });
  // Excel cannot stack independently colored chips inside one cell. Give every
  // person/kind its own row so simultaneous absences retain all names and colors.
  let row = 9;
  for (const person of board.people)
    for (const kind of ['leave', 'reserve']) {
      const entries = absences.filter(
        a => a.personId === person.id && a.kind === kind && dates.some(d => a.start <= d && d <= a.end),
      );
      if (!entries.length) continue;
      const reserved = kind === 'reserve',
        color = colorOf(person.color),
        line = sheet.getRow(row);
      line.height = 24;
      const label = merge(sheet, row, 1, 3, reserved ? '비워 두기' : '휴가');
      label.font = font(palette.muted, true);
      const name = line.getCell(4);
      name.value = person.name;
      name.font = font(color, true);
      name.alignment = { horizontal: 'center', vertical: 'middle', shrinkToFit: true };
      const labels = merge(sheet, row, 5, INFO_COLUMNS, [...new Set(entries.map(a => a.label))].join(' · '));
      labels.font = font(palette.muted, false, 9);
      labels.alignment = { vertical: 'middle', shrinkToFit: true };
      dates.forEach((date, i) => {
        const cell = line.getCell(INFO_COLUMNS + i + 1),
          matches = entries.filter(a => a.start <= date && date <= a.end);
        cell.border = border;
        if (matches.length) {
          absenceStyle(cell, color, reserved);
          cell.value = reserved ? '비움' : '휴가';
          cell.note = matches
            .map(
              a =>
                `${person.name} · ${reserved ? '비워 두기' : '휴가'} · ${a.label}${a.reschedule === false ? ' (일정 유지)' : ''}`,
            )
            .join('\n');
          if (holidays.has(date)) cell.note += `\n공통 휴무 · ${holidays.get(date)}`;
        } else if (holidays.has(date)) cell.fill = fill(palette.holiday);
      });
      row++;
    }
  const indexes = new Map(dates.map((d, i) => [d, i]));
  const groups = board.categories.map((c, i) => ({
    ...c,
    number: String(i + 1),
    tasks: tree.filter(row => row.task.categoryId === c.id).map(row => row.task),
  }));
  for (const group of groups) {
    sheet.getCell(row, 1).value = group.number;
    sheet.getCell(row, 1).fill = fill(palette.pale);
    sheet.getCell(row, 1).font = font(palette.green, true);
    const cell = merge(sheet, row, 2, last, `${group.name}  ·  ${group.tasks.length}`);
    cell.fill = fill(palette.pale);
    cell.font = font(palette.green, true);
    cell.alignment = { indent: 1, vertical: 'middle' };
    sheet.getRow(row++).height = 27;
    for (const task of group.tasks) {
      const entry = treeById.get(task.id)!,
        rollup = rollups.get(task.id);
      const firstRow = row,
        ids: (string | undefined)[] = task.assigneeIds.length ? task.assigneeIds : [undefined];
      for (const id of ids) {
        const person = id ? people.get(id) : undefined,
          work = id ? personTaskDates(task, schedule[task.id], id) : [];
        const line = sheet.getRow(row);
        line.height = 28;
        [
          entry.number,
          task.code,
          task.title,
          rollup ? '요약' : task.milestone ? '마일스톤' : person && id ? person.name + loadSuffix(task, id) : '미배정',
          task.milestone ? 0 : work.length || null,
          rollup?.start
            ? utc(rollup.start)
            : task.milestone && task.earliestStart
              ? utc(task.earliestStart)
              : work[0]
                ? utc(work[0])
                : null,
          rollup?.end
            ? utc(rollup.end)
            : task.milestone && task.earliestStart
              ? utc(task.earliestStart)
              : work.at(-1)
                ? utc(work.at(-1)!)
                : null,
          task.milestone ? null : (rollup?.progress ?? task.progress ?? 0) / 100,
        ].forEach((v, i) => {
          const c = line.getCell(i + 1);
          c.value = v;
          c.border = border;
          c.alignment = {
            vertical: 'middle',
            horizontal: i < 3 ? 'left' : 'center',
            shrinkToFit: true,
            ...(i === 2 ? { indent: entry.depth - 1 } : {}),
          };
        });
        for (const col of [6, 7]) line.getCell(col).numFmt = 'yyyy-mm-dd';
        line.getCell(5).numFmt = '0"일"';
        line.getCell(8).numFmt = '0%';
        line.getCell(3).font = font(palette.ink, true);
        // Only the top-left cell of a merged range may own a comment.
        if (row === firstRow) line.getCell(3).note = [task.type, task.notes].filter(Boolean).join('\n');
        if (person) line.getCell(4).font = font(colorOf(person.color), true);
        const away = absences.filter(
            a => a.personId === id && (a.kind === 'leave' || reservationInterruptsWork(work, a)),
          ),
          workDates = new Set(work);
        dates.forEach((date, i) => {
          const c = line.getCell(INFO_COLUMNS + i + 1);
          c.border = border;
          const absent = away.filter(a => a.start <= date && date <= a.end);
          if (holidays.has(date)) c.fill = fill(palette.holiday);
          // The top rows show every reservation. Task lanes show only a break
          // between this same person's earlier and resumed work on this task.
          else if (person && absent.some(a => a.kind === 'reserve')) absenceStyle(c, colorOf(person.color), true);
          if (absent.length && !workDates.has(date))
            c.note = absent.map(a => `${a.label}${a.reschedule === false ? ' (일정 유지)' : ''}`).join('\n');
          if (task.milestone && date === task.earliestStart) {
            c.value = '◆';
            c.font = font(palette.ink, true, 11);
            c.alignment = { horizontal: 'center', vertical: 'middle' };
            c.note = `${task.title} · 마일스톤 ${date}`;
          }
          if (rollup?.start && rollup.end && date >= rollup.start && date <= rollup.end) {
            const edge: Partial<ExcelJS.Border> = { style: 'medium', color: { argb: 'FF28332F' } };
            c.border = {
              top: edge,
              ...(date === rollup.start || i === 0 ? { left: edge } : {}),
              ...(date === rollup.end || i === dates.length - 1 ? { right: edge } : {}),
            };
          }
        });
        if (person)
          for (const segment of taskBars(task, schedule[task.id], indexes, person.id).segments) {
            const from = INFO_COLUMNS + segment.start + 1,
              to = from + segment.length - 1;
            const c = merge(sheet, row, from, to, segment.length === 1 ? '●' : `${person.name} · ${segment.length}일`);
            const color = colorOf(person.color);
            c.fill = fill(color);
            c.font = font(textColor(color), true, 9);
            c.alignment = { horizontal: 'center', vertical: 'middle', shrinkToFit: true };
            const segmentDates = dates.slice(segment.start, segment.start + segment.length);
            const notes = away
              .filter(a => segmentDates.some(date => a.start <= date && date <= a.end))
              .map(a => `${a.start} ~ ${a.end} · ${a.label}${a.reschedule === false ? ' (일정 유지)' : ''}`);
            c.note = [
              `${task.title}\n${person.name} · ${segmentDates[0]} ~ ${segmentDates.at(-1)} · ${segment.length}일`,
              ...notes,
            ].join('\n');
          }
        row++;
      }
      if (row - firstRow > 1) for (const col of [1, 2, 3, 8]) sheet.mergeCells(firstRow, col, row - 1, col);
    }
  }
  if (!board.tasks.length) merge(sheet, row, 1, last, '등록된 업무가 없습니다.');
  finish(sheet, last);
}

function table(
  book: ExcelJS.Workbook,
  name: string,
  boardName: string,
  exportedOn: string,
  headings: string[],
  widths: number[],
  rows: ExcelJS.CellValue[][],
  dateColumns: number[] = [],
) {
  const sheet = baseSheet(book, name, widths);
  title(
    sheet,
    `${boardName} · ${name}`,
    `내보낸 날짜 ${exportedOn}  ·  전체 데이터 · 일정표의 날짜는 이 파일을 받은 시점의 스냅샷입니다.`,
    headings.length,
  );
  sheet.getRow(3).height = 8;
  const header = sheet.getRow(4);
  header.values = headings;
  header.height = 28;
  header.eachCell(cell => {
    cell.fill = fill(palette.pale);
    cell.font = font(palette.green, true);
  });
  rows.forEach(values => {
    const row = sheet.addRow(values);
    row.height = 42;
    row.eachCell(cell => {
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = border;
      if (row.number % 2 === 0) cell.fill = fill('F7F9F5');
    });
    for (const col of dateColumns) row.getCell(col).numFmt = 'yyyy-mm-dd';
  });
  if (rows.length) sheet.autoFilter = { from: 'A4', to: { row: sheet.rowCount, column: headings.length } };
  else {
    const empty = merge(
      sheet,
      5,
      1,
      headings.length,
      `등록된 ${name === '휴가·휴무' ? '휴가·휴무' : '업무'}가 없습니다.`,
    );
    empty.font = font(palette.muted);
    sheet.getRow(5).height = 30;
  }
  sheet.views = [{ state: 'frozen', xSplit: 2, ySplit: 4, topLeftCell: 'C5', showGridLines: false }];
  sheet.pageSetup.printTitlesRow = '1:4';
  finish(sheet, headings.length);
  return sheet;
}

export function createExcelWorkbook(snapshot: ExcelSnapshot) {
  const { board, schedule, exportedOn } = snapshot,
    chunks = periods(snapshot);
  const firstDate = chunks[0][0],
    lastDate = chunks.at(-1)!.at(-1)!;
  const visibleHolidays = board.holidays.filter(holiday => holiday.date >= firstDate && holiday.date <= lastDate);
  const book = new ExcelJS.Workbook();
  book.creator = '모아';
  book.created = utc(exportedOn);
  book.modified = utc(exportedOn);
  chunks.forEach(dates =>
    chart(book, snapshot, dates, chunks.length === 1 ? '일정표' : `일정표 ${dates[0].slice(0, 7)}`),
  );
  const person = new Map(board.people.map(p => [p.id, p.name])),
    categories = new Map(board.categories.map(c => [c.id, c.name]));
  const ordered = taskTree(board),
    rollups = taskRollups(board, schedule);
  const rows = ordered.flatMap(({ task, number }) =>
    (task.assigneeIds.length ? task.assigneeIds : [undefined]).map(id => {
      const dates = id ? personTaskDates(task, schedule[task.id], id) : [];
      const rollup = rollups.get(task.id);
      return [
        number,
        categories.get(task.categoryId) ?? '미분류',
        task.code,
        task.title,
        task.type,
        rollup ? '요약' : task.milestone ? '마일스톤' : id ? (person.get(id) ?? '') : '미배정',
        task.milestone ? 0 : dates.length || null,
        rollup?.start
          ? utc(rollup.start)
          : task.milestone && task.earliestStart
            ? utc(task.earliestStart)
            : dates[0]
              ? utc(dates[0])
              : null,
        rollup?.end
          ? utc(rollup.end)
          : task.milestone && task.earliestStart
            ? utc(task.earliestStart)
            : dates.at(-1)
              ? utc(dates.at(-1)!)
              : null,
        task.milestone ? null : (rollup?.progress ?? task.progress ?? 0) / 100,
        task.notes,
        dates.join(', '),
        id && task.load?.[id] !== undefined ? task.load[id] / 100 : null,
      ];
    }),
  );
  const details = table(
    book,
    '업무 목록',
    board.name,
    exportedOn,
    [
      'WBS 번호',
      '카테고리',
      '코드',
      '업무',
      '유형',
      '담당자',
      '투입일',
      '시작일',
      '종료일',
      '진행률',
      '메모',
      '배정 작업일',
      '명시한 투입률',
    ],
    [12, 18, 12, 36, 10, 16, 9, 14, 14, 10, 48, 60, 16],
    rows,
    [8, 9],
  );
  for (let row = 5; row <= details.rowCount; row++) {
    details.getCell(row, 10).numFmt = '0%';
    details.getCell(row, 13).numFmt = '0%';
    const number = String(details.getCell(row, 1).value ?? '');
    details.getCell(row, 4).alignment = {
      ...details.getCell(row, 4).alignment,
      indent: Math.max(0, number.split('.').length - 2),
    };
  }
  const calendar = table(
    book,
    '휴가·휴무',
    board.name,
    exportedOn,
    ['구분', '담당자', '시작일', '종료일', '이름', '일정 자동 조정'],
    [16, 20, 16, 16, 44, 20],
    [
      ...visibleHolidays.map(h => ['공통 휴무', '전체', utc(h.date), utc(h.date), h.name, '예']),
      ...board.leaves.map(l => [
        '휴가',
        person.get(l.personId) ?? '',
        utc(l.start),
        utc(l.end),
        l.label,
        l.reschedule === false ? '아니요 (표시만)' : '예',
      ]),
      ...(board.reservedTimes ?? []).map(r => [
        '비워 두기',
        person.get(r.personId) ?? '',
        utc(r.start),
        utc(r.end),
        r.label,
        '예',
      ]),
    ],
    [3, 4],
  );
  const people = new Map(board.people.map(p => [p.id, p]));
  [...board.leaves, ...(board.reservedTimes ?? [])].forEach((entry, i) => {
    const person = people.get(entry.personId);
    if (!person) return;
    const row = calendar.getRow(5 + visibleHolidays.length + i),
      color = colorOf(person.color);
    absenceStyle(row.getCell(1), color, i >= board.leaves.length);
    row.getCell(2).font = font(color, true);
  });
  return book;
}

// The WBS view of the same tree: a structure sheet and a definition sheet, numbered like the screen.
export function createWbsWorkbook(snapshot: ExcelSnapshot) {
  const { board, schedule, exportedOn } = snapshot;
  const book = new ExcelJS.Workbook();
  book.creator = '모아';
  book.created = utc(exportedOn);
  book.modified = utc(exportedOn);
  const tree = taskTree(board),
    rollups = taskRollups(board, schedule);
  const rows: ExcelJS.CellValue[][] = [];
  const definitions: ExcelJS.CellValue[][] = [];
  board.categories.forEach((category, index) => {
    rows.push([String(index + 1), category.name, '', '', null, null, null, null, '', '', '']);
    for (const { task, number } of tree.filter(row => row.task.categoryId === category.id)) {
      const rollup = rollups.get(task.id),
        scheduled = schedule[task.id];
      const start = rollup ? rollup.start : task.milestone ? task.earliestStart : scheduled?.start;
      const end = rollup ? rollup.end : task.milestone ? task.earliestStart : scheduled?.end;
      rows.push([
        number,
        task.title,
        statusLabels[rollup ? rollup.status : (task.status ?? 'todo')],
        rollup
          ? '요약'
          : task.milestone
            ? '마일스톤'
            : task.assigneeIds.map(id => board.people.find(p => p.id === id)?.name ?? '').join(', ') || '미배정',
        start ? utc(start) : null,
        end ? utc(end) : null,
        rollup ? rollup.dates.length : task.milestone ? 0 : (task.duration ?? null),
        task.milestone && task.progress === undefined ? null : (rollup ? rollup.progress : (task.progress ?? 0)) / 100,
        task.owner ?? '',
        task.deliverable ?? '',
        task.acceptance ?? '',
      ]);
      definitions.push([
        number,
        task.title,
        task.owner ?? '',
        task.deliverable ?? '',
        task.acceptance ?? '',
        task.notes,
      ]);
    }
  });
  const sheet = table(
    book,
    'WBS',
    board.name,
    exportedOn,
    ['WBS 번호', '업무명', '상태', '담당자', '시작일', '종료일', '근무일', '진행률', '책임', '산출물', '완료 기준'],
    [12, 40, 9, 20, 13, 13, 9, 9, 18, 40, 40],
    rows,
    [5, 6],
  );
  for (let row = 5; row <= sheet.rowCount; row++) {
    const number = String(sheet.getCell(row, 1).value ?? '');
    sheet.getCell(row, 8).numFmt = '0%';
    sheet.getCell(row, 2).alignment = {
      ...sheet.getCell(row, 2).alignment,
      indent: Math.max(0, number.split('.').length - 1),
    };
    if (!number.includes('.')) sheet.getRow(row).eachCell(cell => (cell.font = font(palette.green, true)));
  }
  table(
    book,
    'WBS 정의서',
    board.name,
    exportedOn,
    ['WBS 번호', '업무명', '책임', '산출물', '완료 기준', '메모'],
    [12, 36, 18, 45, 45, 45],
    definitions,
  );
  return book;
}

export function createWorkloadWorkbook(snapshot: ExcelSnapshot) {
  if (!snapshot.workload) throw new Error('인력·공수 조회 기간을 확인해 주세요.');
  const { unit, from, to, personId } = snapshot.workload;
  const value = (known: number) => (unit === 'monthly' ? known / 1000 : Math.round((known / 60) * 100) / 100);
  const data = workloadTables({ data: snapshot.board, schedule: snapshot.schedule }, unit, from, to, personId);
  const book = new ExcelJS.Workbook();
  book.creator = '모아';
  book.created = utc(snapshot.exportedOn);
  for (const [name, rows] of [
    ['사람별', data.people],
    ['업무별', data.tasks],
  ] as const) {
    const sheet = table(
      book,
      name,
      `${snapshot.board.name} · ${unit === 'monthly' ? '월별 M/M' : '일별 시간'} · ${from} ~ ${to} · 1 M/M = ${snapshot.board.hoursPerMonth ?? 160}시간`,
      snapshot.exportedOn,
      ['번호', name === '사람별' ? '담당자' : '업무명', ...data.columns, '확인된 합계', '미정 칸'],
      [12, 30, ...data.columns.map(() => 14), 18, 12],
      rows.map(row => {
        const total = sumWorkload(row.cells);
        return [
          row.number ?? '',
          row.name,
          ...row.cells.map(cell => (cell.unknown ? '미정' : value(cell.known))),
          value(total.known),
          total.unknown,
        ];
      }),
    );
    for (let r = 5; r <= sheet.rowCount; r++) {
      const row = rows[r - 5];
      sheet.getCell(r, 2).alignment = { ...sheet.getCell(r, 2).alignment, indent: Math.max(0, (row.depth ?? 1) - 1) };
      for (let c = 3; c <= data.columns.length + 3; c++)
        sheet.getCell(r, c).numFmt = unit === 'monthly' ? '0.000' : 'General';
      if (row.summary)
        sheet.getRow(r).eachCell(cell => {
          cell.fill = fill(palette.pale);
          cell.font = font(palette.green, true);
        });
      row.cells.forEach((cell, i) => {
        if (cell.unknown) sheet.getCell(r, i + 3).note = `확인된 값 ${value(cell.known)}, 미정 ${cell.unknown}칸`;
      });
    }
  }
  return book;
}

export async function buildExcel(snapshot: ExcelSnapshot): Promise<ArrayBuffer> {
  const workbook =
    snapshot.kind === 'workload'
      ? createWorkloadWorkbook(snapshot)
      : snapshot.kind === 'wbs'
        ? createWbsWorkbook(snapshot)
        : createExcelWorkbook(snapshot);
  const content = await workbook.xlsx.writeBuffer();
  return Uint8Array.from(new Uint8Array(content)).buffer;
}
