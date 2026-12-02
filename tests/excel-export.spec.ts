import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
import { writeFile } from 'node:fs/promises';
import { buildExcel, createExcelWorkbook } from '../src/excelExport';
import { calculateSchedule, createMovePlan } from '../src/scheduling';
import { personTaskDates, type Board } from '../src/types';
import { auditBoard } from './coreAuditFixtures';
import { reservedVisibilityBoard } from './reservedVisibilityFixture';

const exportedOn = '2026-09-21';
async function workbook(board: Board) {
  const schedule = calculateSchedule(board),
    original = JSON.stringify({ board, schedule });
  const content = await buildExcel({ board, schedule, exportedOn });
  expect(JSON.stringify({ board, schedule })).toBe(original);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(content);
  return { book, content, schedule };
}

test('미래 공휴일만으로 엑셀 일정표가 프로젝트 밖까지 길어지지 않는다', async () => {
  const board = auditBoard();
  board.holidays = [
    { date: '2026-09-18', name: '프로젝트 휴무' },
    { date: '2027-12-25', name: '미래 공휴일' },
  ];
  const { book } = await workbook(board);
  expect(book.worksheets.map(sheet => sheet.name)).toEqual(['일정표', '업무 목록', '휴가·휴무']);
  const chart = book.getWorksheet('일정표')!;
  const dates = [...Array(chart.columnCount - 8)].map((_, i) =>
    (chart.getCell(6, i + 9).value as Date).toISOString().slice(0, 10),
  );
  expect(dates.at(-1)! < '2027-01-01').toBe(true);
  const calendar = book.getWorksheet('휴가·휴무')!;
  expect(calendar.getCell('E5').value).toBe('프로젝트 휴무');
  expect(calendar.rowCount).toBe(5);
});

for (const kind of ['fresh', 'partial', 'mixed', 'overlap', 'split'])
  test(`엑셀 ${kind}: 웹의 실제 담당자별 작업일과 색상·분할·일수 일치`, async ({}, info) => {
    let board = auditBoard(kind);
    if (kind === 'split') board = createMovePlan(board, 'demo-4', ['backend'])('2026-09-23');
    board.holidays.push({ date: '2026-10-12', name: '공통 휴무' });
    board.leaves.push({
      id: 'display',
      personId: 'frontend',
      start: '2026-09-16',
      end: '2026-09-16',
      label: '오전 외근',
      reschedule: false,
    });
    board.reservedTimes = [
      { id: 'reserve', personId: 'design', start: '2026-10-13', end: '2026-10-15', label: '여유 시간' },
    ];
    const { book, content, schedule } = await workbook(board);
    expect(book.worksheets.map(s => s.name)).toEqual(['일정표', '업무 목록', '휴가·휴무']);
    const sheet = book.worksheets[0];
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', xSplit: 8, ySplit: 7 });
    expect(sheet.pageSetup.printTitlesRow).toBe('1:7');
    const dates = new Map<number, string>();
    for (let col = 9; col <= sheet.columnCount; col++) {
      const date = sheet.getCell(6, col).value as Date;
      expect(date).toBeInstanceOf(Date);
      expect([0, 6]).not.toContain(date.getUTCDay());
      dates.set(col, date.toISOString().slice(0, 10));
    }
    for (const task of board.tasks)
      for (const person of board.people.filter(p => task.assigneeIds.includes(p.id))) {
        const rows = [...Array(sheet.rowCount)].map((_, i) => sheet.getRow(i + 1));
        const row = rows.find(r => r.getCell(3).value === task.title && r.getCell(4).value === person.name)!;
        expect(row, `${task.title}/${person.name}`).toBeTruthy();
        const filled = [...dates]
          .filter(([col]) => {
            const fill = row.getCell(col).fill;
            return (
              fill?.type === 'pattern' &&
              fill.pattern === 'solid' &&
              fill.fgColor?.argb === `FF${person.color.slice(1).toUpperCase()}`
            );
          })
          .map(([, date]) => date);
        expect(filled).toEqual(personTaskDates(task, schedule[task.id], person.id));
        expect(row.getCell(5).value).toBe(filled.length);
        expect(row.getCell(8).value).toBe((task.progress ?? 0) / 100);
        // These reservations follow all design work: only the top calendar is hatched.
        for (const col of dates.keys()) expect(row.getCell(col).fill).not.toMatchObject({ pattern: 'lightUp' });
      }
    expect(sheet.getCell('A3').value).toContain('빗금 = 비워 두기');
    const reservation = [...Array(sheet.rowCount)]
      .map((_, i) => sheet.getRow(i + 1))
      .find(r => r.getCell(1).value === '비워 두기' && r.getCell(4).value === '디자인')!;
    for (const [col, date] of dates)
      if (date >= '2026-10-13' && date <= '2026-10-15') {
        expect(reservation.getCell(col).fill).toMatchObject({
          type: 'pattern',
          pattern: 'lightUp',
          fgColor: { argb: 'FFD19B62' },
        });
        expect(reservation.getCell(col).value).toBe('비움');
      }
    const holidayCol = [...dates].find(([, d]) => d === '2026-10-12')![0];
    expect(sheet.getCell(6, holidayCol).note).toContain('공통 휴무');
    expect(book.getWorksheet('업무 목록')!.rowCount - 4).toBe(
      board.tasks.reduce((n, t) => n + Math.max(1, t.assigneeIds.length), 0),
    );
    await writeFile(info.outputPath(`${kind}.xlsx`), Buffer.from(content));
  });

for (const overlap of [false, true])
  test(`비워 두기는 상단에 모두 보이고 같은 업무·담당자의 중단 구간에만 빗금: ${overlap}`, async ({}, info) => {
    const board = reservedVisibilityBoard(overlap),
      { book, content, schedule } = await workbook(board);
    expect(personTaskDates(board.tasks[1], schedule.resumed, 'a')).toEqual([
      '2026-09-07',
      '2026-09-08',
      '2026-09-14',
      '2026-09-15',
    ]);
    const chart = book.getWorksheet('일정표')!,
      rows = [...Array(chart.rowCount)].map((_, i) => chart.getRow(i + 1));
    const actual: { task: string; person: string; dates: string[] }[] = [];
    for (const task of board.tasks)
      for (const person of board.people.filter(p => task.assigneeIds.includes(p.id))) {
        const row = rows.find(r => r.getCell(3).value === task.title && r.getCell(4).value === person.name)!;
        const dates: string[] = [];
        for (let col = 9; col <= chart.columnCount; col++)
          if ((row.getCell(col).fill as ExcelJS.FillPattern)?.pattern === 'lightUp')
            dates.push((chart.getCell(6, col).value as Date).toISOString().slice(0, 10));
        if (dates.length) actual.push({ task: task.id, person: person.id, dates });
      }
    expect(actual).toEqual([{ task: 'resumed', person: 'a', dates: ['2026-09-09', '2026-09-10', '2026-09-11'] }]);
    expect(rows.filter(r => r.getCell(1).value === '비워 두기')).toHaveLength(3);
    expect(book.getWorksheet('휴가·휴무')!.rowCount - 4).toBe(5);
    await writeFile(info.outputPath('reserved-interruption.xlsx'), Buffer.from(content));
  });

test('분할 엑셀의 시트 밖에서 시작·재개하는 업무도 비워 둔 중간 구간을 표시', async () => {
  const board = reservedVisibilityBoard();
  board.tasks = [{ ...board.tasks[0], duration: 3, earliestStart: '2026-09-01' }];
  board.reservedTimes = [{ id: 'long', personId: 'a', start: '2026-09-02', end: '2027-03-02', label: '긴 대기' }];
  const { book } = await workbook(board),
    charts = book.worksheets.filter(s => s.name.startsWith('일정표'));
  expect(charts).toHaveLength(2);
  for (const chart of charts) {
    const row = [...Array(chart.rowCount)]
      .map((_, i) => chart.getRow(i + 1))
      .find(r => r.getCell(3).value === board.tasks[0].title)!;
    for (let col = 9; col <= chart.columnCount; col++) {
      const date = (chart.getCell(6, col).value as Date).toISOString().slice(0, 10);
      expect((row.getCell(col).fill as ExcelJS.FillPattern)?.pattern === 'lightUp').toBe(
        date >= '2026-09-02' && date <= '2027-03-02',
      );
    }
  }
});

test('동시 휴가·비워 두기는 사람별 색과 이름을 보존하고 같은 사람의 두 종류도 숨기지 않음', async ({}, info) => {
  const board = auditBoard();
  board.people = board.people.map(p => ({
    ...p,
    name: p.id === 'frontend' ? '민수' : p.id === 'backend' ? '지수' : '수진',
  }));
  board.people.push({ id: 'unassigned', name: '서연', color: '#9459B8' });
  board.holidays = [{ date: '2026-10-15', name: '공통 휴무' }];
  board.leaves = [
    { id: 'blue', personId: 'frontend', start: '2026-10-13', end: '2026-10-15', label: '연차' },
    { id: 'display', personId: 'frontend', start: '2026-09-16', end: '2026-09-16', label: '외근', reschedule: false },
    { id: 'green', personId: 'backend', start: '2026-10-13', end: '2026-10-13', label: '반차' },
    { id: 'no-task', personId: 'unassigned', start: '2026-10-13', end: '2026-10-13', label: '연차' },
  ];
  board.reservedTimes = [
    { id: 'blue-reserve', personId: 'frontend', start: '2026-10-13', end: '2026-10-15', label: '여유 시간' },
    { id: 'green-reserve', personId: 'backend', start: '2026-10-14', end: '2026-10-14', label: '고객사 대기' },
    { id: 'gold-reserve', personId: 'design', start: '2026-10-13', end: '2026-10-13', label: '검토 대기' },
  ];
  const { book, content } = await workbook(board),
    chart = book.getWorksheet('일정표')!,
    calendar = book.getWorksheet('휴가·휴무')!;
  const rows = [...Array(chart.rowCount)].map((_, i) => chart.getRow(i + 1));
  const absenceRows = rows.filter(r => ['휴가', '비워 두기'].includes(String(r.getCell(1).value)));
  expect(absenceRows).toHaveLength(6);
  for (const [entries, kind] of [
    [board.leaves, '휴가'],
    [board.reservedTimes, '비워 두기'],
  ] as const)
    for (const entry of entries) {
      const person = board.people.find(p => p.id === entry.personId)!,
        color = `FF${person.color.slice(1).toUpperCase()}`;
      const row = absenceRows.find(r => r.getCell(1).value === kind && r.getCell(4).value === person.name)!;
      expect(row.getCell(4).font.color?.argb).toBe(color);
      for (let col = 9; col <= chart.columnCount; col++) {
        const date = (chart.getCell(6, col).value as Date).toISOString().slice(0, 10);
        if (date < entry.start || date > entry.end) continue;
        const cell = row.getCell(col);
        expect(cell.fill).toMatchObject({
          type: 'pattern',
          pattern: kind === '휴가' ? 'solid' : 'lightUp',
          fgColor: { argb: color },
        });
        expect(cell.value).toBe(kind === '휴가' ? '휴가' : '비움');
        expect(cell.note).toContain(person.name);
        expect(cell.note).toContain(entry.label);
        if ('reschedule' in entry && entry.reschedule === false) expect(cell.note).toContain('일정 유지');
      }
      const detail = [...Array(calendar.rowCount)]
        .map((_, i) => calendar.getRow(i + 1))
        .find(
          r => r.getCell(1).value === kind && r.getCell(2).value === person.name && r.getCell(5).value === entry.label,
        )!;
      expect(detail.getCell(1).fill).toMatchObject({
        fgColor: { argb: color },
        pattern: kind === '휴가' ? 'solid' : 'lightUp',
      });
      expect(detail.getCell(2).font.color?.argb).toBe(color);
    }
  // Display-only leave must not recolor or hide an existing work segment.
  const work = rows.find(r => r.getCell(3).value === '첫 화면 만들기' && r.getCell(4).value === '민수')!;
  const displayCol = [...Array(chart.columnCount - 8)]
    .map((_, i) => i + 9)
    .find(col => (chart.getCell(6, col).value as Date).toISOString().slice(0, 10) === '2026-09-16')!;
  expect(work.getCell(displayCol).value).toContain('민수');
  expect(work.getCell(displayCol).fill).toMatchObject({ pattern: 'solid', fgColor: { argb: 'FF5B8DEF' } });
  await writeFile(info.outputPath('person-absence-colors.xlsx'), Buffer.from(content));
});

test('엑셀 미배정·빈 공간·한글·수식처럼 보이는 텍스트는 누락이나 실행 없이 보존', async () => {
  const board = auditBoard();
  board.tasks = [
    {
      ...board.tasks[0],
      title: '=1+1',
      code: '+SUM(A1:A2)',
      notes: '@한글\n줄바꿈 <>&',
      assigneeIds: [],
      duration: null,
    },
  ];
  board.name = '업무 / "시트" [안내]';
  const { book } = await workbook(board),
    detail = book.getWorksheet('업무 목록')!;
  expect(detail.getCell('D5').value).toBe('=1+1');
  expect(detail.getCell('D5').type).toBe(ExcelJS.ValueType.String);
  expect(detail.getCell('C5').value).toBe('+SUM(A1:A2)');
  expect(detail.getCell('K5').value).toBe('@한글\n줄바꿈 <>&');
  expect(detail.getCell('F5').value).toBe('미배정');
  expect(detail.getCell('H5').value).toBeNull();
  expect((await workbook({ ...board, tasks: [], categories: [] })).book.worksheets[0].getCell('A9').value).toBe(
    '등록된 업무가 없습니다.',
  );
});

test('엑셀 6개월보다 긴 일정은 시트를 나눠 모든 작업일과 윤년 날짜를 보존', async () => {
  const board = auditBoard();
  board.tasks = [{ ...board.tasks[0], earliestStart: '2027-11-01', duration: 260, assigneeIds: ['frontend'] }];
  const { book, schedule } = await workbook(board);
  const sheets = book.worksheets.filter(s => s.name.startsWith('일정표'));
  expect(sheets.length).toBeGreaterThan(1);
  const exported: string[] = [];
  for (const sheet of sheets)
    for (let col = 9; col <= sheet.columnCount; col++) {
      const row = [...Array(sheet.rowCount)]
        .map((_, i) => sheet.getRow(i + 1))
        .find(r => r.getCell(3).value === board.tasks[0].title)!;
      if (
        row.getCell(col).fill?.type === 'pattern' &&
        (row.getCell(col).fill as ExcelJS.FillPattern).fgColor?.argb === 'FF5B8DEF'
      )
        exported.push((sheet.getCell(6, col).value as Date).toISOString().slice(0, 10));
    }
  expect(exported).toEqual(schedule['demo-0'].dates);
  expect(exported).toContain('2028-02-29');
});

test('지나치게 큰 엑셀은 생성 전에 중단하며 데이터나 일정을 자르지 않음', () => {
  const board = auditBoard();
  board.tasks = Array.from({ length: 1000 }, (_, i) => ({ ...board.tasks[0], id: `task-${i}` }));
  const schedule = { huge: { start: '2000-01-01', end: '2100-12-31', dates: [] } };
  expect(() => createExcelWorkbook({ board, schedule, exportedOn })).toThrow('CSV');
});

// Many simultaneous assignments exercise workbook size without changing the planner.
test('업무 1000개·담당자별 3000줄도 누락 없이 엑셀로 생성', async ({}, info) => {
  const board = auditBoard();
  board.allowOverlap = true;
  board.tasks = Array.from({ length: 1000 }, (_, i) => ({
    ...board.tasks[0],
    id: `task-${i}`,
    title: `업무 ${i + 1}`,
  }));
  const { book, content } = await workbook(board);
  expect(book.getWorksheet('업무 목록')!.rowCount).toBe(3004);
  expect(book.getWorksheet('업무 목록')!.getCell('D3004').value).toBe('업무 1000');
  await info.attach('size', {
    body: JSON.stringify({ tasks: 1000, assignments: 3000, bytes: content.byteLength }),
    contentType: 'application/json',
  });
});

test('병합 셀 메모는 대표 셀에만 저장하고 막대 중간 표시용 휴가 안내도 보존', async () => {
  const board = auditBoard(),
    task = board.tasks[0],
    personId = task.assigneeIds[0];
  task.notes = '공동 업무의 상세 메모';
  task.duration = 3;
  const dates = personTaskDates(task, calculateSchedule(board)[task.id], personId);
  expect(dates.length).toBeGreaterThan(2);
  board.leaves.push({
    id: 'middle-display',
    personId,
    start: dates[1],
    end: dates[1],
    label: '중간 외근',
    reschedule: false,
  });
  const { book } = await workbook(board);
  for (const sheet of book.worksheets)
    sheet.eachRow(row =>
      row.eachCell(cell => {
        if (cell.isMerged && cell.master.address !== cell.address)
          expect(cell.note, `${sheet.name}!${cell.address}`).toBeUndefined();
      }),
    );
  const chart = book.getWorksheet('일정표')!,
    notes: string[] = [];
  chart.eachRow(row =>
    row.eachCell(cell => {
      if (typeof cell.note === 'string') notes.push(cell.note);
    }),
  );
  expect(notes.filter(note => note.includes(task.notes))).toHaveLength(1);
  expect(notes.some(note => note.startsWith(task.title + '\n') && note.includes('중간 외근 (일정 유지)'))).toBe(true);
});

test('명시한 투입률을 웹과 같은 담당자 표기·숫자 셀로 내보내며 날짜는 보존한다', async () => {
  const board = auditBoard('mixed');
  const before = calculateSchedule(board);
  board.tasks[0].load = { [board.tasks[0].assigneeIds[0]]: 50 };
  const { book, schedule } = await workbook(board);
  expect(schedule).toEqual(before);
  const chart = book.getWorksheet('일정표')!;
  expect([...Array(chart.rowCount)].some((_, i) => chart.getCell(i + 1, 4).value === '디자인 50%')).toBe(true);
  expect(book.getWorksheet('업무 목록')!.getCell('M5').value).toBe(0.5);
  expect(book.getWorksheet('업무 목록')!.getCell('M5').numFmt).toBe('0%');
});
