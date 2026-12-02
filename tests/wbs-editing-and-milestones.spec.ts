import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
import { calculateSchedule, prepareEdit } from '../src/scheduling';
import { applyAssignment } from '../src/assignmentChanges';
import { childBlock, editTask, hierarchyMessages, placeTask, taskRollups, taskTree } from '../src/taskHierarchy';
import { fromMilestone, isWorkday, milestoneOffDay, setMilestoneDate, toMilestone } from '../src/milestones';
import { inlineAssignment, simpleAssignment, updateTask } from '../src/inlineEdits';
import { validateLocalBoard } from '../src/validateLocalBoard';
import { buildExcel } from '../src/excelExport';
import { scheduleCSV } from '../src/csvExport';
import { rowChange } from '../src/rowOrder';
import { limits } from '../src/boardContract';
import { hierarchyBoard, hierarchyTask } from './hierarchyFixture';
import { auditBoard } from './coreAuditFixtures';
import type { Board, Task } from '../src/types';

const milestone = (id: string, date: string, fields: Partial<Task> = {}) =>
  hierarchyTask(id, { milestone: true, duration: 0, earliestStart: date, ...fields });
const others = (board: Board, except: string[] = []) =>
  Object.fromEntries(Object.entries(calculateSchedule(board)).filter(([id]) => !except.includes(id)));

test('요약 기간은 마일스톤 날짜를 포함하고 진행률은 제외하며 상태를 계산한다', { tag: '@scenario-C359' }, () => {
  const base = hierarchyBoard();
  let board = placeTask(base, base.tasks[0], { parentId: 'S', categoryId: 'c' }, 'unused').board;
  board = editTask(board, milestone('M', '2026-10-16', { parentId: 'S', progress: 0 }), 'unused').board;
  validateLocalBoard(board);
  const rollup = taskRollups(board, calculateSchedule(board)).get('S')!;
  expect(rollup).toMatchObject({ start: '2026-10-05', end: '2026-10-16', progress: 100, status: 'doing', leaves: 2 });
  // Worked days stay the assigned dates; the milestone only bounds the span.
  expect(rollup.dates).toEqual(calculateSchedule(board).A.dates);
  const statuses = (values: (Task['status'] | undefined)[]) => {
    const tasks = values.map((status, i) => hierarchyTask(`L${i}`, { parentId: 'S', ...(status ? { status } : {}) }));
    return taskRollups({ ...base, plan: undefined, tasks: [hierarchyTask('S'), ...tasks] }, {}).get('S')!.status;
  };
  expect(statuses(['done', 'done'])).toBe('done');
  expect(statuses(['done', 'todo'])).toBe('doing');
  expect(statuses(['doing', undefined])).toBe('doing');
  expect(statuses([undefined, 'todo'])).toBe('todo');
  // A summary with only a milestone has a one-day span and no worked days.
  const only = {
    ...base,
    plan: undefined,
    tasks: [hierarchyTask('S'), milestone('M', '2026-10-16', { parentId: 'S' })],
  };
  expect(taskRollups(only, {}).get('S')).toMatchObject({
    start: '2026-10-16',
    end: '2026-10-16',
    dates: [],
    progress: 0,
  });
});

test(
  '마일스톤 아래로는 끌기·폼·하위 추가 어느 방법으로도 넣지 못하고 데이터가 그대로다',
  { tag: '@scenario-C360' },
  () => {
    const base = hierarchyBoard();
    const board = editTask(base, milestone('M', '2026-10-16'), 'unused').board;
    const snapshot = JSON.stringify(board);
    const row = taskTree(board).find(r => r.task.id === 'M')!;
    expect(childBlock(board, row)).toBe(hierarchyMessages.milestoneParent);
    expect(() => rowChange(board, { kind: 'task', id: 'B', name: 'B', categoryId: 'c' }, 'M', true, 'inside')).toThrow(
      hierarchyMessages.milestoneParent,
    );
    expect(() => editTask(board, { ...board.tasks.find(t => t.id === 'T')!, parentId: 'M' }, 'x')).toThrow(
      hierarchyMessages.milestoneParent,
    );
    expect(() => editTask(board, hierarchyTask('new', { parentId: 'M' }), 'x')).toThrow(
      hierarchyMessages.milestoneParent,
    );
    expect(JSON.stringify(board)).toBe(snapshot);
    // The stage-0 contract rejects it too, so the server never stores a milestone parent.
    expect(() =>
      validateLocalBoard({ ...board, tasks: [...board.tasks, hierarchyTask('child', { parentId: 'M' })] }),
    ).toThrow();
    // Depth and count limits are explained on the add button before any form opens.
    let deep = base;
    for (const [id, parentId] of [
      ['D1', null],
      ['D2', 'D1'],
      ['D3', 'D2'],
    ] as const)
      deep = editTask(deep, hierarchyTask(id, { parentId }), 'unused').board;
    expect(
      childBlock(
        deep,
        taskTree(deep).find(r => r.task.id === 'D3')!,
      ),
    ).toBe(hierarchyMessages.depth);
    expect(
      childBlock(
        deep,
        taskTree(deep).find(r => r.task.id === 'D2')!,
      ),
    ).toBe('');
    const full = { ...base, tasks: Array.from({ length: limits.tasks }, (_, i) => hierarchyTask(`F${i}`)) };
    expect(childBlock(full, taskTree(full)[0])).toBe(hierarchyMessages.count);
  },
);

test(
  '마일스톤 추가·이동·전환은 다른 일정을 밀지 않고 배정된 상위 아래에서는 A′를 만든다',
  { tag: '@scenario-C361' },
  () => {
    for (const planned of [false, true]) {
      const base = hierarchyBoard();
      const board = planned ? prepareEdit(base, { ...base, plan: undefined }) : base;
      const before = calculateSchedule(board);
      const added = prepareEdit(board, editTask(board, milestone('M', '2026-10-21'), 'unused').board);
      expect(calculateSchedule(added)).toEqual(before);
      const moved = setMilestoneDate(added, 'M', '2026-10-28');
      expect(calculateSchedule(moved)).toEqual(before);
      expect(moved.tasks.find(t => t.id === 'M')!.earliestStart).toBe('2026-10-28');
      // A new milestone cannot take A's assignment, so A′ receives it and the milestone follows.
      const change = editTask(board, milestone('M', '2026-10-21', { parentId: 'A' }), 'A-prime');
      const next = prepareEdit(board, change.board);
      validateLocalBoard(next);
      expect(next.tasks.filter(t => t.parentId === 'A').map(t => t.id)).toEqual(['A-prime', 'M']);
      expect(calculateSchedule(next)['A-prime']).toEqual(before.A);
      expect(others(next, ['A', 'A-prime'])).toEqual(others(board, ['A']));
      expect(change.message).toBe(hierarchyMessages.move('A', 'M'));
    }
    const plain = hierarchyTask('P', { progress: 30, status: 'doing', notes: '메모', load: { p: 50 } });
    const converted = toMilestone(plain, '2026-10-21');
    expect(converted).toEqual({
      ...plain,
      milestone: true,
      duration: 0,
      assigneeIds: [],
      earliestStart: '2026-10-21',
      load: undefined,
    });
    expect(Object.hasOwn(converted, 'load')).toBe(false);
    const back = fromMilestone(converted);
    expect(back.milestone).toBeUndefined();
    expect(back).toMatchObject({ duration: null, earliestStart: '', status: 'doing', notes: '메모' });
    const holidays = { holidays: [{ date: '2026-10-21', name: '휴무' }] };
    expect(isWorkday(holidays, '2026-10-21')).toBe(false);
    expect(isWorkday(holidays, '2026-10-24')).toBe(false);
    expect(isWorkday(holidays, '2026-10-22')).toBe(true);
    // A holiday added later keeps the date; the board still validates and only warns.
    const kept = { ...hierarchyBoard(), ...holidays, tasks: [...hierarchyBoard().tasks, milestone('M', '2026-10-21')] };
    validateLocalBoard(kept);
    expect(milestoneOffDay(kept, kept.tasks.at(-1)!)).toBe(true);
  },
);

test('그 자리 근무일·시작일 편집은 같은 입력의 배정 팝오버와 결과가 같다', { tag: '@scenario-C362' }, () => {
  for (const kind of ['fresh', 'partial', 'mixed', 'overlap', 'rated']) {
    const board = auditBoard(kind),
      schedule = calculateSchedule(board);
    for (const task of board.tasks.filter(simpleAssignment) as (Task & { duration: number })[]) {
      const popover = (duration: number, date: string, dateChanged: boolean) =>
        applyAssignment(board, {
          taskId: task.id,
          people: task.assigneeIds,
          duration,
          participation: [],
          date,
          dateChanged,
          position: '__keep',
        });
      const days = inlineAssignment(board, schedule, task, { duration: task.duration + 2 });
      expect(calculateSchedule(days.board)).toEqual(
        calculateSchedule(popover(task.duration + 2, schedule[task.id].start, false)),
      );
      expect(days.intent).toMatchObject({ kind: 'assignment', dateChanged: false, position: '__keep' });
      const date = '2026-10-07';
      let expected: Board | Error;
      try {
        expected = popover(task.duration, date, true);
      } catch (error) {
        expected = error as Error;
      }
      if (expected instanceof Error)
        expect(() => inlineAssignment(board, schedule, task, { date })).toThrow(expected.message);
      else
        expect(calculateSchedule(inlineAssignment(board, schedule, task, { date }).board)).toEqual(
          calculateSchedule(expected),
        );
    }
  }
  const split = auditBoard('partial').tasks[0];
  expect(simpleAssignment(split)).toBe(false);
  expect(simpleAssignment(hierarchyTask('none'))).toBe(false);
  expect(simpleAssignment(milestone('M', '2026-10-21'))).toBe(false);
});

test('WBS 엑셀 두 시트와 일정 내보내기의 마일스톤이 화면 번호·값과 같다', { tag: '@scenario-C364' }, async () => {
  const base = hierarchyBoard();
  let board = placeTask(base, base.tasks[0], { parentId: 'S', categoryId: 'c' }, 'unused').board;
  board = editTask(board, milestone('M', '2026-10-16', { parentId: 'S', status: 'done' }), 'unused').board;
  board = prepareEdit(base, updateTask(board, 'A', { status: 'done' }));
  const schedule = calculateSchedule(board);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await buildExcel({ board, schedule, exportedOn: '2026-10-12', kind: 'wbs' }));
  expect(book.worksheets.map(sheet => sheet.name)).toEqual(['WBS', 'WBS 정의서']);
  const sheet = book.getWorksheet('WBS')!;
  const rows = Array.from({ length: sheet.rowCount - 4 }, (_, i) => sheet.getRow(i + 5).values as unknown[]);
  const tree = taskTree(board);
  const expected = board.categories.flatMap((category, i) => [
    String(i + 1),
    ...tree.filter(row => row.task.categoryId === category.id).map(row => row.number),
  ]);
  expect(rows.map(values => values[1])).toEqual(expected);
  const byNumber = new Map(rows.map(values => [values[1], values]));
  const summary = tree.find(row => row.task.id === 'S')!.number;
  const iso = (value: unknown) => (value as Date).toISOString().slice(0, 10);
  expect(byNumber.get(summary)!.slice(2, 4)).toEqual(['S', '완료']);
  expect(iso(byNumber.get(summary)![5])).toBe('2026-10-05');
  expect(iso(byNumber.get(summary)![6])).toBe('2026-10-16');
  const markerNumber = tree.find(row => row.task.id === 'M')!.number;
  expect(byNumber.get(markerNumber)!.slice(2, 5)).toEqual(['M', '완료', '마일스톤']);
  expect(byNumber.get(markerNumber)![7]).toBe(0);
  const definitions = book.getWorksheet('WBS 정의서')!;
  const aNumber = tree.find(row => row.task.id === 'A')!.number;
  const aRow = Array.from(
    { length: definitions.rowCount - 4 },
    (_, i) => definitions.getRow(i + 5).values as unknown[],
  ).find(values => values[1] === aNumber)!;
  expect(aRow.slice(2, 7)).toEqual(['A', '책임자', '산출물', '완료 기준', '범위']);
  // The schedule exports show the milestone date instead of an empty unassigned row.
  const csv = scheduleCSV(board, schedule);
  const line = csv.split('\r\n').find(text => text.includes('"  M"'))!;
  expect(line).toContain('"마일스톤"');
  expect(line).toContain('"2026-10-16","2026-10-16"');
  const full = new ExcelJS.Workbook();
  await full.xlsx.load(await buildExcel({ board, schedule, exportedOn: '2026-10-12' }));
  const list = full.getWorksheet('업무 목록')!;
  const listRow = Array.from({ length: list.rowCount - 4 }, (_, i) => list.getRow(i + 5).values as unknown[]).find(
    values => values[4] === 'M',
  )!;
  expect(listRow[6]).toBe('마일스톤');
  expect(iso(listRow[8])).toBe('2026-10-16');
});

test('일정 엑셀은 앞뒤 마일스톤과 마일스톤만 있는 보드의 날짜까지 포함한다', { tag: '@scenario-C374' }, async () => {
  for (const mode of ['before', 'after', 'only']) {
    const board = hierarchyBoard();
    const date = mode === 'before' ? '2026-09-30' : '2027-08-02';
    const marker = milestone('outside', date);
    board.tasks = mode === 'only' ? [marker] : [...board.tasks, marker];
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await buildExcel({ board, schedule: calculateSchedule(board), exportedOn: '2026-10-13' }));
    const diamonds: { date: string; title: string }[] = [];
    for (const sheet of book.worksheets.filter(s => s.name.startsWith('일정표')))
      sheet.eachRow(row =>
        row.eachCell(cell => {
          if (cell.value === '◆')
            diamonds.push({
              date: ((cell.note as string).match(/\d{4}-\d{2}-\d{2}/) ?? [''])[0],
              title: String(row.getCell(3).value),
            });
        }),
      );
    expect(diamonds).toEqual([{ date, title: 'outside' }]);
  }
});
