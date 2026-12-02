import { workloadRange, workloadTables } from '../src/workloadView';
import { createWorkloadWorkbook } from '../src/excelExport';
import { test, expect } from '@playwright/test';
import { monthlyMM, personLoadDays, workload } from '../src/workload';
import { currentSource } from '../src/projectDocuments';
import { legacyData } from './legacyDocuments';
import { mixedKnownWorkloadBoard, workloadBoard, workloadState } from './workloadFixture';
import { hierarchyTask } from './hierarchyFixture';
import { tutorialCourses } from '../src/tutorialSteps';

test('미정 월에서도 확인된 80시간과 사람별·업무별 합계 1.000을 보존한다', { tag: '@scenario-C412' }, () => {
  const state = workloadState(mixedKnownWorkloadBoard());
  const table = workloadTables(state, 'monthly', '2026-10-01', '2026-10-31');
  expect(table.people.map(row => row.cells)).toEqual([[{ known: 500, unknown: 1 }], [{ known: 500, unknown: 0 }]]);
  expect(table.tasks.find(row => row.id === 'full')!.cells).toEqual([{ known: 500, unknown: 0 }]);
  expect(table.tasks.find(row => row.id === 'unknown')!.cells).toEqual([{ known: 0, unknown: 1 }]);
  expect(table.tasks[0].cells).toEqual([{ known: 1000, unknown: 1 }]);
  const daily = workloadTables(state, 'daily', '2026-10-01', '2026-10-31');
  expect(daily.people[0].cells.reduce((sum, cell) => sum + cell.known, 0)).toBe(4800);
  expect(monthlyMM(workload(state), 'p', ['2026-10'], 160)).toEqual({ '2026-10': null });
  const archived = legacyData('effort');
  expect(() => currentSource(archived, archived.rows[0], state)).toThrow(/투입률/);
});

test(
  '일별 엑셀은 정수에 점을 붙이지 않고 시간과 합계를 소수 둘째 자리로 반올림한다',
  { tag: '@scenario-C413' },
  async () => {
    for (const minutes of [480, 61]) {
      const board = workloadBoard();
      board.people[0].dailyMinutes = minutes;
      const state = workloadState(board);
      const book = createWorkloadWorkbook({
        board,
        schedule: state.schedule,
        exportedOn: '2026-10-14',
        kind: 'workload',
        workload: { unit: 'daily', from: '2026-10-01', to: '2026-10-01' },
      });
      const people = book.getWorksheet('사람별')!,
        tasks = book.getWorksheet('업무별')!;
      expect(people.getCell('C5').value).toBe(minutes === 480 ? 8 : 1.02);
      expect(people.getCell('D5').value).toBe(minutes === 480 ? 8 : 1.02);
      expect(tasks.getCell('C5').value).toBe(minutes === 480 ? 12 : 5.02);
      for (const sheet of [people, tasks])
        for (const address of ['C5', 'D5']) expect(sheet.getCell(address).numFmt).toBe('General');
    }
  },
);

test('전체 안내는 일정·WBS·인력 공수 순서이며 기능별 안내도 같은 순서를 쓴다', { tag: '@scenario-C417' }, () => {
  expect(tutorialCourses.overview.steps.map(step => step.id)).toEqual([
    'overview',
    'first-move',
    'wbs-table',
    'workload',
    'workload-monthly',
    'workload-tasks',
    'complete',
  ]);
  expect(tutorialCourses.workload.steps.map(step => step.id)).toEqual([
    'workload',
    'workload-monthly',
    'workload-tasks',
  ]);
});

test('월 환산은 20일 100% 1.000, 50% 0.500, 200시간 0.800이며 날짜를 보존한다', { tag: '@scenario-C392' }, () => {
  const state = workloadState(),
    entries = workload(state),
    before = structuredClone(state.schedule);
  expect(monthlyMM(entries, 'p', ['2026-10'], 160)).toEqual({ '2026-10': 1000 });
  expect(monthlyMM(entries, 'q', ['2026-10'], 160)).toEqual({ '2026-10': 500 });
  state.data.hoursPerMonth = 200;
  expect(monthlyMM(entries, 'p', ['2026-10'], 200)).toEqual({ '2026-10': 800 });
  expect(workloadState(state.data).schedule).toEqual(before);
});

test('겹침의 미정 월은 null이고 이전 공수와 비교할 때 투입률을 안내한다', { tag: '@scenario-C393' }, () => {
  const board = workloadBoard();
  board.allowOverlap = true;
  delete board.tasks[1].load;
  board.tasks.push(hierarchyTask('overlap', { assigneeIds: ['p'], duration: 1, earliestStart: '2026-10-01' }));
  const state = workloadState(board);
  expect(monthlyMM(workload(state), 'p', ['2026-10', '2026-11'], 160)).toEqual({ '2026-10': null, '2026-11': 0 });
  const archived = legacyData('effort');
  expect(() => currentSource(archived, archived.rows[0], state)).toThrow(/투입률/);
});

test('일정 유지 휴가는 8시간 초과와 1.000 M/M에 포함한다', { tag: '@scenario-C394' }, () => {
  const board = workloadBoard();
  board.leaves = [
    { id: 'leave', personId: 'p', start: '2026-10-01', end: '2026-10-01', label: '교육', reschedule: false },
  ];
  const entries = workload(workloadState(board));
  expect(personLoadDays(board, entries, 'p', '2026-10-01', '2026-10-01')[0]).toMatchObject({
    capacity: 0,
    minutes: 480,
  });
  expect(monthlyMM(entries, 'p', ['2026-10'], 160)).toEqual({ '2026-10': 1000 });
});

test('일반 휴가·공통 휴무·비워 두기·주말은 배정 0분이다', { tag: '@scenario-C395' }, () => {
  const board = workloadBoard();
  board.leaves = [{ id: 'leave', personId: 'p', start: '2026-10-01', end: '2026-10-01', label: '연차' }];
  board.holidays = [{ date: '2026-10-02', name: '휴무' }];
  board.reservedTimes = [{ id: 'reserve', personId: 'p', start: '2026-10-05', end: '2026-10-05', label: '회의' }];
  const entries = workload(workloadState(board));
  for (const date of ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05']) {
    expect(entries.filter(e => e.personId === 'p' && e.date === date)).toEqual([]);
    expect(personLoadDays(board, entries, 'p', date, date)[0]).toMatchObject({
      capacity: 0,
      minutes: 0,
      unknown: false,
    });
  }
  // October has 22 weekdays; three are unavailable, so 19 × 8 / 160 = .950.
  expect(monthlyMM(entries, 'p', ['2026-10'], 160)).toEqual({ '2026-10': 950 });
});

test('프로젝트 월은 배정 기준이고 36개월 페이지·무배정 기준 달을 지킨다', { tag: '@scenario-C396' }, () => {
  const board = workloadBoard();
  board.startDate = '2025-01-01';
  board.tasks = [
    hierarchyTask('first', { assigneeIds: ['p'], duration: 1, earliestStart: '2026-10-01' }),
    hierarchyTask('last', { assigneeIds: ['q'], duration: 1, earliestStart: '2029-10-01' }),
  ];
  const state = workloadState(board);
  expect(workloadRange(state, 'monthly', 'project', '2025-01-01')).toEqual({
    from: '2026-10-01',
    to: '2029-09-30',
    page: 0,
    lastPage: 1,
  });
  expect(workloadRange(state, 'monthly', 'project', '2025-01-01', 1)).toEqual({
    from: '2029-10-01',
    to: '2029-10-31',
    page: 1,
    lastPage: 1,
  });
  board.tasks[1].earliestStart = '2029-09-03';
  expect(workloadRange(workloadState(board), 'monthly', 'project', board.startDate).lastPage).toBe(0);
  board.tasks = [hierarchyTask('m', { milestone: true, duration: 0, earliestStart: '2035-01-02' })];
  expect(workloadRange(workloadState(board), 'monthly', 'project', board.startDate)).toMatchObject({
    from: '2025-01-01',
    to: '2025-01-31',
  });
});

test('업무 트리 롤업은 하위 M/M과 미정 칸 합이며 마일스톤은 0이다', { tag: '@scenario-C397' }, () => {
  const state = workloadState();
  let table = workloadTables(state, 'monthly', '2026-10-01', '2026-10-31');
  expect(table.tasks.map(row => [row.id, row.cells])).toEqual([
    ['summary', [{ known: 1500, unknown: 0 }]],
    ['full', [{ known: 1000, unknown: 0 }]],
    ['half', [{ known: 500, unknown: 0 }]],
    ['milestone', [{ known: 0, unknown: 0 }]],
  ]);
  state.data.allowOverlap = true;
  delete state.data.tasks[1].load;
  state.data.tasks.push(
    hierarchyTask('extra', { parentId: 'summary', assigneeIds: ['p'], duration: 1, earliestStart: '2026-10-01' }),
  );
  table = workloadTables(workloadState(state.data), 'monthly', '2026-10-01', '2026-10-31');
  expect(table.people.map(r => r.cells)).toEqual([[{ known: 950, unknown: 1 }], [{ known: 500, unknown: 0 }]]);
  expect(table.tasks[0].cells).toEqual([{ known: 1450, unknown: 2 }]);
});

for (const unit of ['monthly', 'daily'] as const)
  test(`엑셀 두 시트는 수작업 기대값과 미정을 보존한다 ${unit}`, { tag: '@scenario-C398' }, () => {
    const state = workloadState();
    const book = createWorkloadWorkbook({
      board: state.data,
      schedule: state.schedule,
      exportedOn: '2026-10-14',
      kind: 'workload',
      workload: { unit, from: '2026-10-01', to: '2026-10-31' },
    });
    expect(book.worksheets.map(s => s.name)).toEqual(['사람별', '업무별']);
    expect(book.getWorksheet('사람별')!.getCell('C5').value).toBe(unit === 'monthly' ? 1 : 8);
    expect(book.getWorksheet('사람별')!.getCell('C6').value).toBe(unit === 'monthly' ? 0.5 : 4);
    expect(book.getWorksheet('업무별')!.getCell('C5').value).toBe(unit === 'monthly' ? 1.5 : 12);
    expect(book.getWorksheet('업무별')!.getCell('C8').value).toBe(0);
    state.data.allowOverlap = true;
    delete state.data.tasks[1].load;
    state.data.tasks.push(hierarchyTask('extra', { assigneeIds: ['p'], duration: 1, earliestStart: '2026-10-01' }));
    const changed = workloadState(state.data);
    const unknown = createWorkloadWorkbook({
      board: changed.data,
      schedule: changed.schedule,
      exportedOn: '2026-10-14',
      kind: 'workload',
      workload: { unit, from: '2026-10-01', to: '2026-10-31' },
    });
    expect(unknown.getWorksheet('사람별')!.getCell('C5').value).toBe('미정');
    expect(unknown.getWorksheet('업무별')!.getCell('C6').value).toBe('미정');
  });
