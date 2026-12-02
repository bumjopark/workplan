import { test, expect } from '@playwright/test';
import { importBoard, importFile, importRows, importXlsx } from './importFixture';
import { readImportFile, findHeader, matchColumns, parseImportCSV } from '../src/wbsImportFile';
import { previewWbsImport } from '../src/wbsImport';
import { calculateSchedule, ensurePlan } from '../src/scheduling';
import { taskRollups } from '../src/taskHierarchy';
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { scheduleCSV } from '../src/csvExport';
import { createWbsWorkbook } from '../src/excelExport';

test('엑셀 손 계산 예시와 빈 칸·반복 가져오기를 검증한다', { tag: '@scenario-C477' }, async () => {
  const board = importBoard(),
    before = structuredClone(board);
  const [sheet] = await readImportFile(importFile(await importXlsx()));
  const header = findHeader(sheet.rows),
    mapping = matchColumns(sheet.rows.find(r => r.row === header));
  const result = previewWbsImport(board, sheet, header, mapping);
  expect(result.errors).toEqual([]);
  expect(result).toMatchObject({ categories: 1, tasks: 5, people: 2, filled: 1, fields: 2 });
  expect(result.board.tasks.find(t => t.id === 'A')).toMatchObject({
    owner: 'PM',
    deliverable: '초안',
    acceptance: '고객 승인',
  });
  const byName = (name: string) => result.board.tasks.find(t => t.title === name)!;
  expect(result.schedule.A.dates).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
  expect(result.schedule[byName('화면 설계').id].dates).toEqual(['2026-10-08', '2026-10-12', '2026-10-13']);
  expect(byName('화면 설계').duration).toBe(3);
  expect(byName('출시 보고')).toMatchObject({ milestone: true, earliestStart: '2026-10-30', duration: 0 });
  expect(result.schedule[byName('API 구현').id].dates).toEqual([
    '2026-10-19',
    '2026-10-20',
    '2026-10-21',
    '2026-10-22',
    '2026-10-23',
  ]);
  expect(byName('테스트')).toMatchObject({ assigneeIds: [], duration: null, earliestStart: '2026-10-26' });
  expect(result.rows.find(r => r.path === '개발 › 백엔드')?.days).toBe(5);
  expect(result.schedule).toEqual(calculateSchedule(result.board));
  const again = previewWbsImport(result.board, sheet, header, mapping);
  expect(again.errors).toEqual([]);
  expect(again.changed).toBe(false);
  expect(again.board).toEqual(result.board);
  expect(board).toEqual(before);
});

for (const encoding of ['utf8', 'bom', 'cp949'] as const)
  test(`CSV ${encoding}은 실제 행·번호·한글·수식 방지 표시를 읽는다`, { tag: '@scenario-C480' }, async () => {
    const text = '번호,업무명,메모\r\n1,기획,\r\n"=""1.10""","\'  -설계","첫 줄\n둘째 줄"\r\n1.11,구현,확인';
    const bytes =
      encoding === 'cp949'
        ? readFileSync('tests/fixtures/import-cp949.csv')
        : Buffer.from((encoding === 'bom' ? '\uFEFF' : '') + text);
    const [sheet] = await readImportFile(importFile(bytes, '한글.csv'));
    expect(sheet.rows.map(r => r.row)).toEqual([1, 2, 3, 5]);
    const result = previewWbsImport(importBoard(), sheet, 1, matchColumns(sheet.rows[0]));
    expect(result.errors).toEqual([]);
    expect(result.board.tasks.find(t => t.title === '-설계')).toMatchObject({ notes: '첫 줄\n둘째 줄', code: '' });
  });

test('파일 크기와 데이터 행 상한은 상세 변환 전에 거절한다', { tag: '@scenario-C481' }, async () => {
  let read = false;
  await expect(
    readImportFile({
      name: 'too-big.xlsx',
      size: 10 * 1024 * 1024 + 1,
      arrayBuffer: async () => {
        read = true;
        return new ArrayBuffer(0);
      },
    }),
  ).rejects.toThrow('10MB');
  expect(read).toBe(false);
  const book = new ExcelJS.Workbook();
  book.addWorksheet('큰 시트').addRows([['업무명', '메모'], ...Array.from({ length: 5001 }, () => ['업무', '메모'])]);
  book.addWorksheet('작은 시트').addRows([
    ['업무명', '메모'],
    ['작은 업무', '읽기'],
  ]);
  const sheets = await readImportFile(importFile(Buffer.from(await book.xlsx.writeBuffer())));
  expect(sheets[0].error).toContain('5,000');
  expect(sheets[0].rows).toEqual([]);
  expect(sheets[1].rows[1].cells[0].text).toBe('작은 업무');
  const csv = '업무명\n' + Array.from({ length: 5000 }, (_, i) => `업무${i}`).join('\n');
  expect(parseImportCSV(csv)).toHaveLength(5001);
  expect(() => parseImportCSV(csv + '\n초과\n')).toThrow('5,000');
  const single = new ExcelJS.Workbook();
  const column = single.addWorksheet('업무명 한 열');
  column.addRows([['업무명'], ...Array.from({ length: 5000 }, (_, i) => [`업무${i}`])]);
  const [allowed] = await readImportFile(importFile(Buffer.from(await single.xlsx.writeBuffer())));
  expect(allowed.error).toBeUndefined();
  expect(allowed.rows).toHaveLength(5001);
  column.addRow(['초과']);
  const [denied] = await readImportFile(importFile(Buffer.from(await single.xlsx.writeBuffer())));
  expect(denied.error).toContain('5,001행');
});

test('숫자 표시 1.10과 Excel 백분율·머리글·시트를 보존한다', { tag: '@scenario-C482' }, async () => {
  const book = new ExcelJS.Workbook();
  const s = book.addWorksheet('계획');
  s.addRow(['제목']);
  s.addRow(['번호', '업무명', '진행률', '담당자', '근무일']);
  s.addRow(['1', '기획']);
  s.addRow([1.1, '한글', 0.6, '민수', 2]);
  s.getCell('A4').numFmt = '0.00';
  s.getCell('C4').numFmt = '0%';
  const [sheet] = await readImportFile(importFile(Buffer.from(await book.xlsx.writeBuffer())));
  expect(findHeader(sheet.rows)).toBe(2);
  expect(sheet.rows[3].cells[0].text).toBe('1.10');
  const result = previewWbsImport(importBoard(), sheet, 2, matchColumns(sheet.rows[1]));
  expect(result.errors).toEqual([]);
  expect(result.board.tasks.at(-1)?.progress).toBe(60);
  expect(matchColumns({ row: 1, cells: [{ text: '참여자 / 역할' }, { text: '업무명' }] })).toEqual({ title: 1 });
});

test('모든 잘못된 행 번호를 알리고 보드를 전혀 바꾸지 않는다', { tag: '@scenario-C483' }, async () => {
  const rows = [
    ['번호', '업무명', '시작일', '근무일'],
    ['1', '기획'],
    ['1.1', '', '2026-10-05', 1],
    ['1.2', '날짜', '2026-13-01', 1],
    ['1.3', '기간0', '', 0],
    ['1.4', '기간261', '', 261],
    ['1.1.1.1.1', '깊이'],
    ['1.5', '중복'],
    ['1.6', '중복'],
    ['3.1', '상위없음'],
  ];
  const board = importBoard(),
    [sheet] = await readImportFile(importFile(await importXlsx(rows)));
  const result = previewWbsImport(board, sheet, 1, matchColumns(sheet.rows[0]));
  expect(new Set(result.errors.map(e => e.row))).toEqual(new Set([3, 4, 5, 6, 7, 9, 10]));
  expect(result.changed).toBe(false);
  expect(result.board).toEqual(board);
});

test('업무 상한을 넘는 파일은 일정을 차례로 계산하기 전에 거절한다', { tag: '@scenario-C485' }, async () => {
  const board = importBoard();
  const rows = [
    ['업무명', '담당자', '근무일'],
    ...Array.from({ length: 1000 }, (_, i) => [`새 업무${i}`, '민수', 260]),
  ];
  const [sheet] = await readImportFile(importFile(await importXlsx(rows)));
  const result = previewWbsImport(board, sheet, 1, matchColumns(sheet.rows[0]));
  expect(result.errors).toContainEqual({
    row: 1001,
    message: '업무는 1000개까지 만들 수 있어요. 배정을 옮길 첫 하위 업무도 포함해요.',
  });
  expect(result.board).toEqual(board);
  expect(result.schedule).toEqual({});
});

test('요약 값 무시·마일스톤 하위 거절·들여쓰기와 새 담당자 선택', { tag: '@scenario-C484' }, async () => {
  const rows = [
    ['업무명', '담당자', '시작', '근무일'],
    ['상위', '무시할 사람', '틀린 날짜', 900],
    ['  하위', '지수', '2026-10-12', 2],
  ];
  const [sheet] = await readImportFile(importFile(await importXlsx(rows)));
  const result = previewWbsImport(importBoard(), sheet, 1, matchColumns(sheet.rows[0]), true);
  expect(result.errors).toEqual([]);
  expect(result.people).toBe(0);
  expect(result.categories).toBe(1);
  expect(result.board.tasks.at(-1)?.assigneeIds).toEqual([]);
  expect(result.notices.some(n => n.message.includes('요약 업무'))).toBe(true);
  sheet.rows[1].cells[1].text = '마일스톤';
  expect(
    previewWbsImport(importBoard(), sheet, 1, matchColumns(sheet.rows[0])).errors.some(e =>
      e.message.includes('마일스톤 아래'),
    ),
  ).toBe(true);
});

test('D23의 추가 업무도 한도에 세고 기존 배정은 오류에서 유지한다', { tag: '@scenario-C485' }, async () => {
  const board = importBoard();
  board.tasks.push(
    ...Array.from({ length: 998 }, (_, i) => ({
      ...board.tasks[0],
      id: `idle${i}`,
      title: `미배정${i}`,
      assigneeIds: [],
      duration: null,
      earliestStart: '',
    })),
  );
  const rows = [
    ['번호', '업무명', '담당자', '시작', '근무일'],
    ['1', '기획'],
    ['1.1', '요구사항 정리'],
    ['1.1.1', '새 하위', '지수', '2026-10-12', 2],
  ];
  const [sheet] = await readImportFile(importFile(await importXlsx(rows)));
  const result = previewWbsImport(board, sheet, 1, matchColumns(sheet.rows[0]));
  expect(result.errors.some(e => e.row === 4 && e.message.includes('1000'))).toBe(true);
  expect(result.board).toEqual(board);
});

for (const limit of ['people', 'categories', 'text', 'milestone'] as const)
  test(`가져오기의 ${limit} 한도와 기존 마일스톤 하위를 거절한다`, { tag: '@scenario-C488' }, async () => {
    const board = importBoard();
    if (limit === 'people')
      board.people.push(...Array.from({ length: 99 }, (_, i) => ({ id: `p${i}`, name: `이름${i}`, color: '#5B8DEF' })));
    if (limit === 'categories')
      board.categories.push(...Array.from({ length: 99 }, (_, i) => ({ id: `c${i}`, name: `분류${i}` })));
    if (limit === 'milestone') Object.assign(board.tasks[0], { milestone: true, duration: 0, assigneeIds: [] });
    const rows =
      limit === 'milestone'
        ? [
            ['번호', '업무명'],
            ['1', '기획'],
            ['1.1', '요구사항 정리'],
            ['1.1.1', '새 하위'],
          ]
        : [
            ['번호', '업무명', '담당자', '근무일', '책임'],
            ['1', limit === 'categories' ? '새 분류' : '기획'],
            ['1.1', '새 업무', '새 사람', 2, limit === 'text' ? '가'.repeat(161) : ''],
          ];
    const [sheet] = await readImportFile(importFile(await importXlsx(rows)));
    const result = previewWbsImport(board, sheet, 1, matchColumns(sheet.rows[0]));
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.changed).toBe(false);
    expect(result.board).toEqual(board);
  });

test('WBS 엑셀과 CSV를 빈 보드로 가져오면 내보낸 계층·값을 보존한다', { tag: '@scenario-C486' }, async () => {
  const board = importBoard();
  board.tasks = [
    { ...board.tasks[0], assigneeIds: [], duration: null, earliestStart: '', title: '상위' },
    {
      ...board.tasks[0],
      id: 'child',
      parentId: 'A',
      title: '-하위',
      owner: 'PM',
      deliverable: '산출물',
      acceptance: '완료',
      status: 'doing',
      progress: 60,
      notes: '메모',
    },
    {
      ...board.tasks[0],
      id: 'M',
      title: '출시',
      assigneeIds: [],
      duration: 0,
      earliestStart: '2026-10-30',
      milestone: true,
      status: 'done',
      progress: 60,
    },
  ];
  const empty = { ...board, tasks: [], people: [], categories: [] },
    schedule = calculateSchedule(board);
  const book = createWbsWorkbook({ board, schedule, exportedOn: '2026-10-15' });
  const [sheet] = await readImportFile(importFile(Buffer.from(await book.xlsx.writeBuffer())));
  const header = findHeader(sheet.rows);
  const result = previewWbsImport(empty, sheet, header, matchColumns(sheet.rows.find(r => r.row === header)));
  expect(result.errors).toEqual([]);
  expect(result.board.tasks.map(t => [t.title, t.owner, t.deliverable, t.acceptance, t.status, t.progress])).toEqual([
    ['상위', undefined, '초안', undefined, undefined, undefined],
    ['-하위', 'PM', '산출물', '완료', 'doing', 60],
    ['출시', undefined, '초안', undefined, 'done', 60],
  ]);
  expect(result.board.tasks[1].parentId).toBe(result.board.tasks[0].id);
  const [csv] = await readImportFile(importFile(Buffer.from(scheduleCSV(board, schedule)), '일정.csv'));
  const csvResult = previewWbsImport(empty, csv, 1, matchColumns(csv.rows[0]));
  expect(csvResult.errors).toEqual([]);
  expect(csvResult.board.tasks.map(t => [t.title, t.code, t.duration, t.notes, t.milestone])).toEqual(
    board.tasks.map(t => [t.title, t.code, t.duration, t.notes, t.milestone]),
  );
});
test('기존 검토 뒤의 공동 업무는 10월 15일까지 배치된다', { tag: '@scenario-C478' }, async () => {
  const board = importBoard();
  board.tasks.push({ ...board.tasks[0], id: 'review', title: '기존 검토', earliestStart: '2026-10-08', duration: 2 });
  const [sheet] = await readImportFile(importFile(await importXlsx()));
  const result = previewWbsImport(board, sheet, 1, matchColumns(sheet.rows[0]));
  expect(result.errors).toEqual([]);
  const row = result.rows.find(r => r.row === 4)!;
  expect(result.schedule[row.taskId].dates).toEqual(['2026-10-13', '2026-10-14', '2026-10-15']);
  expect(row.changes).toContain('파일 종료 10/13 → 계산 10/15');
});
test('D23은 기존 배정을 A′에 보존하고 새 하위를 파일 값으로 넣는다', { tag: '@scenario-C479' }, async () => {
  const board = importBoard();
  Object.assign(board.tasks[0], {
    owner: 'PM',
    deliverable: '초안',
    acceptance: '고객 승인',
    status: 'doing',
    progress: 60,
  });
  const rows = [
    importRows()[0],
    ['1', '기획'],
    ['1.1', '요구사항 정리'],
    ['1.1.1', '요구사항 인터뷰', '지수', '2026-10-12', '', 2],
  ];
  const [sheet] = await readImportFile(importFile(await importXlsx(rows)));
  const result = previewWbsImport(board, sheet, 1, matchColumns(sheet.rows[0]));
  expect(result.errors).toEqual([]);
  const child = result.board.tasks.find(t => t.parentId === 'A' && t.title === '요구사항 정리')!;
  expect(child).toMatchObject({
    assigneeIds: ['p'],
    duration: 3,
    earliestStart: '2026-10-05',
    status: 'doing',
    progress: 60,
    code: '',
    notes: '',
  });
  expect(result.schedule[child.id].dates).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
  const interview = result.board.tasks.find(t => t.title === '요구사항 인터뷰')!;
  expect(result.schedule[interview.id].dates).toEqual(['2026-10-12', '2026-10-13']);
  expect(result.board.tasks.find(t => t.id === 'A')).toMatchObject({
    owner: 'PM',
    deliverable: '초안',
    acceptance: '고객 승인',
    assigneeIds: [],
  });
  expect(taskRollups(result.board, result.schedule).get('A')).toMatchObject({ start: '2026-10-05', end: '2026-10-13' });
  expect(result.rows.find(r => r.taskId === 'A')).toMatchObject({ start: '2026-10-05', end: '2026-10-13', days: 5 });
  expect(result.notices.some(n => n.message === '요구사항 정리의 배정을 같은 이름의 하위 업무로 옮겨요')).toBe(true);
});

for (const mode of ['participation', 'allocations', 'load'] as const)
  test(`D23은 ${mode}와 기존 plan의 배정도 A′로 옮긴다`, { tag: '@scenario-C479' }, async () => {
    let board = importBoard();
    board.people.push({ id: 'q', name: '영희', color: '#C17E60' });
    const a = board.tasks[0];
    if (mode === 'participation') {
      a.assigneeIds = ['p', 'q'];
      a.participation = [{ personId: 'q', startDay: 2, days: 2 }];
    } else if (mode === 'allocations') {
      a.assigneeIds = ['p', 'q'];
      a.allocations = [
        { id: 'ap', assigneeIds: ['p'], duration: 3, earliestStart: '2026-10-05' },
        { id: 'aq', assigneeIds: ['q'], duration: 2, earliestStart: '2026-10-12' },
      ];
    } else {
      board.allowOverlap = true;
      a.load = { p: 50 };
    }
    board = ensurePlan(board);
    const before = structuredClone(board);
    const [sheet] = await readImportFile(
      importFile(
        await importXlsx([
          importRows()[0],
          ['1', '기획'],
          ['1.1', '요구사항 정리'],
          ['1.1.1', '요구사항 인터뷰', '지수', '2026-10-19', '', 2],
        ]),
      ),
    );
    const result = previewWbsImport(board, sheet, 1, matchColumns(sheet.rows[0]));
    expect(result.errors).toEqual([]);
    const child = result.board.tasks.find(t => t.parentId === 'A' && t.title === '요구사항 정리')!;
    for (const key of [
      'assigneeIds',
      'duration',
      'allocations',
      'participation',
      'load',
      'earliestStart',
      'progress',
      'status',
    ] as const)
      expect(child[key], key).toEqual(a[key]);
    expect(result.schedule[child.id].personDates?.p ?? result.schedule[child.id].dates).toEqual([
      '2026-10-05',
      '2026-10-06',
      '2026-10-07',
    ]);
    if (mode !== 'load')
      expect(result.schedule[child.id].personDates?.q).toEqual(
        mode === 'participation' ? ['2026-10-06', '2026-10-07'] : ['2026-10-12', '2026-10-13'],
      );
    expect(result.board.plan?.some(s => s.taskId === 'A')).toBe(false);
    if (mode === 'allocations')
      expect(result.board.plan?.filter(s => ['ap', 'aq'].includes(s.taskId))).toEqual(before.plan);
    else expect(result.board.plan?.some(s => s.taskId === child.id)).toBe(true);
    expect(board).toEqual(before);
  });
