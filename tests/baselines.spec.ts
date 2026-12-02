import { test, expect } from '@playwright/test';
import {
  baselineBoard,
  baselineState,
  independentBaselineBoard,
  largeBaselineBoard,
  unknownBaselineBoard,
} from './baselineFixture';
import { hierarchyTask } from './hierarchyFixture';
import {
  captureBaseline,
  compareBaseline,
  commonWorkdayDelta,
  checkBaselineRequest,
  differenceMM,
  checkDemoDocuments,
  documentBytes,
} from '../src/baselines';
import { baselineWorkbook } from '../src/baselineExport';
import type { StoredDocument } from '../src/projectDocuments';

const stamp = '2026-10-14T03:00:00Z';
const snapshot = (board = baselineBoard()) => captureBaseline(baselineState(board), '협의안', stamp);

test('독립 배정의 근무일은 WBS와 같은 2일이고 요약은 4일 롤업이다', { tag: '@scenario-C442' }, () => {
  const state = baselineState(independentBaselineBoard());
  expect(state.schedule.A.personDates).toEqual({ p: ['2026-10-05', '2026-10-06'], q: ['2026-10-13', '2026-10-14'] });
  const data = captureBaseline(state, '독립 배정');
  expect(data.tasks[1].days).toBe(2);
  expect(data.tasks[0].days).toBe(4);
  expect(data.tasks[1]).toMatchObject({
    start: '2026-10-05',
    end: '2026-10-14',
    monthly: { '2026-10': { minutes: 1920, unknown: false } },
  });
});

test('배정이 없는 담당자는 2b 호환 공수 값에도 미정 대신 0으로 남긴다', { tag: '@scenario-C443' }, async () => {
  const board = baselineBoard();
  board.people.push({ id: 'q', name: '지수', color: '#43A58F' });
  const data = snapshot(board);
  expect(data.rows[2].monthly).toEqual({});
  expect(data.rows[2].values).toEqual({ '2026-10': 0 });
  const book = await baselineWorkbook(data);
  expect(book.getWorksheet('사람별 MM')!.getCell('B5').value).toBe(0);
});

test('기준선은 5근무일 2400분과 업무 정의를 저장하고 메모는 빼놓는다', { tag: '@scenario-C419' }, () => {
  const before = baselineState();
  const unchanged = JSON.stringify(before);
  const data = captureBaseline(before, '협의안', stamp);
  expect(before.schedule.A.dates).toEqual(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-12']);
  expect(data.tasks[0]).toEqual({
    number: '1.1',
    parentNumber: '',
    title: '업무 A',
    category: '구현',
    milestone: false,
    summary: false,
    status: 'todo',
    progress: 0,
    start: '2026-10-05',
    end: '2026-10-12',
    days: 5,
    role: '민수',
    owner: '제품 책임',
    deliverable: '검증 결과',
    acceptance: '필수 검사 통과',
    monthly: { '2026-10': { minutes: 2400, unknown: false } },
  });
  expect(data.rows[1].monthly).toEqual({ '2026-10': { minutes: 2400, unknown: false } });
  expect(data.rows[1].values).toEqual({ '2026-10': 250 });
  expect(data.sourceRevision).toBe(1);
  expect(data.capturedAt).toBe(stamp);
  expect(JSON.stringify(data)).not.toContain('공개하면 안 되는 메모');
  expect(JSON.stringify(before)).toBe(unchanged);
});

test('기준선의 요약 롤업·마일스톤·미배정과 상위 번호를 보관한다', { tag: '@scenario-C419' }, () => {
  const board = baselineBoard();
  board.tasks = [
    hierarchyTask('S', { progress: 99, status: 'done' }),
    { ...board.tasks[0], parentId: 'S', progress: 60, status: 'doing' },
    hierarchyTask('M', { parentId: 'S', milestone: true, duration: 0, earliestStart: '2026-10-15', status: 'done' }),
    hierarchyTask('U'),
  ];
  const data = snapshot(board);
  expect(data.tasks[0]).toMatchObject({
    number: '1.1',
    summary: true,
    progress: 60,
    status: 'doing',
    start: '2026-10-05',
    end: '2026-10-15',
    days: 5,
    monthly: { '2026-10': { minutes: 2400, unknown: false } },
  });
  expect(data.tasks[1]).toMatchObject({ number: '1.1.1', parentNumber: '1.1' });
  expect(data.tasks[2]).toMatchObject({
    milestone: true,
    start: '2026-10-15',
    end: '2026-10-15',
    days: 0,
    monthly: {},
  });
  expect(data.tasks[3]).toMatchObject({ start: '', end: '', days: 0, monthly: {} });
});

test('휴무를 건너 시작·종료 +2와 10/8→10/12 +1을 센다', { tag: '@scenario-C420' }, () => {
  const before = snapshot(),
    board = baselineBoard();
  board.tasks[0].earliestStart = '2026-10-07';
  const current = baselineState(board);
  expect(current.schedule.A.dates).toEqual(['2026-10-07', '2026-10-08', '2026-10-12', '2026-10-13', '2026-10-14']);
  expect(compareBaseline(before, captureBaseline(current, '현재'), ['2026-10-09']).tasks[0]).toMatchObject({
    start: 2,
    end: 2,
  });
  expect(commonWorkdayDelta('2026-10-08', '2026-10-12', ['2026-10-09'])).toBe(1);
  expect(commonWorkdayDelta('2026-10-12', '2026-10-08', ['2026-10-09'])).toBe(-1);
  expect(commonWorkdayDelta('2026-10-05', '2026-10-07', [])).toBe(2);
});

test('월 환산 기준과 투입률 변화는 분으로 비교한다', { tag: '@scenario-C421' }, () => {
  const before = snapshot(),
    board = baselineBoard();
  board.hoursPerMonth = 200;
  const equal = compareBaseline(before, snapshot(board), ['2026-10-09']);
  expect(equal).toMatchObject({ hoursPerMonth: 200, originalHours: 160 });
  expect(equal.people[0].months['2026-10']).toEqual({
    before: { minutes: 2400, unknown: false },
    after: { minutes: 2400, unknown: false },
    minutes: 0,
    unknown: false,
  });
  board.hoursPerMonth = 160;
  board.tasks[0].load = { p: 50 };
  expect(compareBaseline(before, snapshot(board), []).people[0].months['2026-10']).toEqual({
    before: { minutes: 2400, unknown: false },
    after: { minutes: 1200, unknown: false },
    minutes: -1200,
    unknown: false,
  });
  expect(before.hoursPerMonth).toBe(160);
});

test('기준선 뒤 추가·삭제는 업무 ID로 맞추고 삭제한 값은 남긴다', { tag: '@scenario-C422' }, () => {
  const board = baselineBoard();
  board.tasks.push(
    hierarchyTask('D', {
      title: '지울 업무',
      owner: '남겨야 할 책임',
      assigneeIds: ['p'],
      duration: 2,
      earliestStart: '2026-10-13',
    }),
  );
  const before = snapshot(board);
  board.tasks = [board.tasks[0], hierarchyTask('C', { title: '새 업무' })];
  board.tasks[0].title = '이름 변경';
  const result = compareBaseline(before, snapshot(board), []);
  expect(result.tasks.map(row => row.change)).toEqual(['same', 'deleted', 'added']);
  expect(result.tasks[1].before).toMatchObject({
    title: '지울 업무',
    owner: '남겨야 할 책임',
    start: '2026-10-13',
    end: '2026-10-14',
    days: 2,
  });
  expect(result.tasks[0].after?.title).toBe('이름 변경');
});

test('미정이 섞여도 확인 0.500→0.600의 +0.100을 보존한다', { tag: '@scenario-C423' }, () => {
  const board = unknownBaselineBoard(),
    before = snapshot(board);
  expect(before.rows[1].monthly).toEqual({ '2026-10': { minutes: 4800, unknown: true } });
  expect(before.rows[1].values).toEqual({});
  board.tasks = [board.tasks[0]];
  board.tasks[0].load = { p: 60 };
  expect(compareBaseline(before, snapshot(board), []).people[0].months['2026-10']).toEqual({
    before: { minutes: 4800, unknown: true },
    after: { minutes: 5760, unknown: false },
    minutes: 960,
    unknown: true,
  });
});

test('엑셀은 저장 당시 0.250과 현재 기준 0.200·0.000을 분리한다', { tag: '@scenario-C424' }, async () => {
  const before = snapshot(),
    board = baselineBoard();
  board.hoursPerMonth = 200;
  const book = await baselineWorkbook(before, compareBaseline(before, snapshot(board), ['2026-10-09']));
  expect(book.worksheets.map(sheet => sheet.name)).toEqual(['기준선 WBS', '사람별 MM', '업무별 MM', '현재와 비교']);
  expect(book.getWorksheet('사람별 MM')!.getCell('B4').value).toBe(0.25);
  expect(book.getWorksheet('사람별 MM')!.getCell('B4').numFmt).toBe('0.000');
  expect(book.getWorksheet('사람별 MM')!.getCell('A2').value).toContain('160시간');
  expect(book.getWorksheet('기준선 WBS')!.getCell('G4').numFmt).toBe('0%');
  expect(book.getWorksheet('현재와 비교')!.getCell('E4').numFmt).toBe('+0;-0;0');
  const rows = book.getWorksheet('현재와 비교')!.getSheetValues();
  expect(rows).toContainEqual([, '민수', '2026-10', 0.2, 0.2, 0]);
  const alone = await baselineWorkbook(before);
  expect(alone.worksheets).toHaveLength(3);
  board.tasks[0].progress = 60;
  const progress = await baselineWorkbook(snapshot(board));
  expect(progress.getWorksheet('기준선 WBS')!.getCell('G4').value).toBe(0.6);
  const unknown = snapshot(unknownBaselineBoard()),
    known = unknownBaselineBoard();
  known.tasks = [known.tasks[0]];
  known.tasks[0].load = { p: 60 };
  const mixed = await baselineWorkbook(unknown, compareBaseline(unknown, snapshot(known), []));
  expect(mixed.getWorksheet('사람별 MM')!.getCell('B4').value).toBe('미정');
  expect(mixed.getWorksheet('사람별 MM')!.getCell('B4').note).toBe('확인된 값 0.5');
  const sheet = mixed.getWorksheet('현재와 비교')!;
  let found = false;
  sheet.eachRow(row => {
    if (row.getCell(1).value === '민수') {
      expect(row.getCell(5).value).toBe('미정');
      expect(row.getCell(5).note).toBe('확인된 차이 +0.100');
      found = true;
    }
  });
  expect(found).toBe(true);
});

test('기준선은 일정 유지 휴가의 배정·소수 분·긴 기간을 그대로 담는다', { tag: '@scenario-C425' }, () => {
  const board = baselineBoard();
  board.people[0].dailyMinutes = 7;
  board.tasks[0].load = { p: 33 };
  board.leaves = [
    { id: 'leave', personId: 'p', label: '일정 유지', start: '2026-10-06', end: '2026-10-06', reschedule: false },
  ];
  const saved = snapshot(board);
  expect(saved.rows[1].monthly['2026-10']).toEqual({ minutes: 11.55, unknown: false });
  board.tasks.push(
    hierarchyTask('future', { assigneeIds: ['p'], duration: 1, earliestStart: '2030-10-01', load: { p: 100 } }),
  );
  expect(snapshot(board).months).toEqual(['2026-10', '2030-10']);
  const empty = baselineBoard();
  empty.tasks = [];
  expect(snapshot(empty).months).toEqual(['2026-10']);
});

test('문서 공동 한도와 UTF-8 요청 한도는 저장 전에 거절된다', { tag: '@scenario-C426' }, () => {
  const data = snapshot();
  const record: StoredDocument = { id: 'base', status: 'final', revision: 1, data, updatedAt: stamp, shareUrl: null };
  expect(() =>
    checkDemoDocuments(
      Array.from({ length: 100 }, (_, i) => ({ ...record, id: `d${i}` })),
      data,
    ),
  ).toThrow('100개');
  const large = { ...record, data: { ...data, note: 'x'.repeat(32 * 1024 * 1024) } };
  expect(() => checkDemoDocuments([large], data)).toThrow('32MB');
  expect(documentBytes({ t: '가', n: [1, 2] })).toBe(25);
  const oversized = snapshot(largeBaselineBoard());
  expect(new TextEncoder().encode(JSON.stringify({ id: 'large', data: oversized })).length).toBeGreaterThan(2_000_000);
  expect(() => checkBaselineRequest('large', oversized)).toThrow('아직 저장되지 않았어요');
});

test(
  'M/M 차이는 화면에 보인 두 값의 차이라 0.063→0.125는 +0.062, 삭제는 −0.063이다',
  { tag: '@scenario-C447' },
  async () => {
    // 25% of 480 minutes for five workdays is 600 minutes: 600 / 9600 = 0.0625, shown as 0.063.
    const board = baselineBoard();
    board.tasks[0].load = { p: 25 };
    const before = snapshot(board);
    expect(before.rows[1].monthly['2026-10']).toEqual({ minutes: 600, unknown: false });
    board.tasks[0].load = { p: 50 };
    const raised = compareBaseline(before, snapshot(board), []);
    const cell = raised.people[0].months['2026-10'];
    expect(cell.minutes).toBe(600);
    expect(differenceMM(cell.before, cell.after, 160)).toBe(62);
    const book = await baselineWorkbook(before, raised);
    const rows = book.getWorksheet('현재와 비교')!.getSheetValues();
    expect(rows).toContainEqual([, '민수', '2026-10', 0.063, 0.125, 0.062]);
    expect(rows).toContainEqual([, '1.1', '업무 A', '2026-10', 0.063, 0.125, 0.062]);
    board.tasks = [];
    const removed = compareBaseline(before, snapshot(board), []);
    const gone = removed.taskMM[0].months['2026-10'];
    expect(differenceMM(gone.before, gone.after, 160)).toBe(-63);
    const emptied = (await baselineWorkbook(before, removed)).getWorksheet('현재와 비교')!.getSheetValues();
    expect(emptied).toContainEqual([, '민수', '2026-10', 0.063, 0, -0.063]);
    expect(emptied).toContainEqual([, '1.1', '업무 A', '2026-10', 0.063, 0, -0.063]);
  },
);

test('업무별 M/M은 WBS 번호를 함께 쓰고 엑셀 저장 시각은 현지 시각이다', { tag: '@scenario-C448' }, async () => {
  const zone = process.env.TZ;
  process.env.TZ = 'Asia/Seoul';
  try {
    const board = baselineBoard();
    board.tasks = [hierarchyTask('S'), { ...board.tasks[0], parentId: 'S' }];
    const data = snapshot(board);
    const book = await baselineWorkbook(data, compareBaseline(data, snapshot(board), []));
    const tasks = book.getWorksheet('업무별 MM')!;
    // 03:00 UTC is 12:00 in Seoul.
    expect(tasks.getCell('A2').value).toBe('저장 시각 2026-10-14 12:00 · 1 M/M = 160시간');
    expect(book.getWorksheet('사람별 MM')!.getCell('A2').value).toBe(tasks.getCell('A2').value);
    expect([1, 2, 3].map(column => tasks.getRow(3).getCell(column).value)).toEqual(['번호', '업무명', '2026-10']);
    expect([1, 2, 3].map(column => tasks.getRow(5).getCell(column).value)).toEqual(['1.1.1', '업무 A', 0.25]);
    expect(tasks.getCell('C5').numFmt).toBe('0.000');
    expect(compareBaseline(data, snapshot(board), []).taskMM.map(row => row.number)).toEqual(['1.1', '1.1.1']);
    const values = book.getWorksheet('현재와 비교')!.getSheetValues();
    expect(values).toContainEqual([, '번호', '업무명', '월', '기준선', '현재', '차이']);
    expect(values).toContainEqual([, '1.1.1', '업무 A', '2026-10', 0.25, 0.25, 0]);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
