import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { calculateSchedule, ensurePlan, prepareEdit } from '../src/scheduling';
import { deleteTaskTree, editTask, hierarchyMessages, placeTask, taskRollups, taskTree } from '../src/taskHierarchy';
import { validateLocalBoard } from '../src/validateLocalBoard';
import { hierarchyBoard, hierarchyTask } from './hierarchyFixture';
import type { Board } from '../src/types';
import { limits } from '../src/boardContract';
import { createExcelWorkbook } from '../src/excelExport';
import { scheduleCSV } from '../src/csvExport';
import { mergeDraft, recoverDraft } from '../src/editing';

test('엑셀·CSV 번호와 들여쓰기는 표시 순서를 따르고 코드와 저장 데이터는 유지한다', { tag: '@scenario-C349' }, () => {
  const base = hierarchyBoard();
  let board = put(put(base, 'A', 'S'), 'B', 'S');
  for (const reverse of [false, true]) {
    if (reverse) board = put(board, 'B', 'S', 'A', false);
    const saved = JSON.stringify(board),
      schedule = calculateSchedule(board);
    const book = createExcelWorkbook({ board, schedule, exportedOn: '2026-10-08' });
    const sheet = book.getWorksheet('일정표')!;
    const rows = Array.from({ length: sheet.rowCount }, (_, i) => sheet.getRow(i + 1));
    const root = rows.find(r => r.getCell(3).value === 'S')!;
    const a = rows.find(r => r.getCell(3).value === 'A')!,
      b = rows.find(r => r.getCell(3).value === 'B')!;
    expect(rows.some(r => r.getCell(1).value === '1')).toBe(true);
    expect(root.getCell(1).value).toBe('1.1');
    expect(root.getCell(8).value).toBe(0.63);
    expect(a.getCell(1).value).toBe(reverse ? '1.1.2' : '1.1.1');
    expect(b.getCell(1).value).toBe(reverse ? '1.1.1' : '1.1.2');
    expect(a.getCell(2).value).toBe('A-code');
    expect(a.getCell(3).alignment.indent).toBe(1);
    const csv = scheduleCSV(board, schedule);
    expect(csv).toContain(`"=""${reverse ? '1.1.2' : '1.1.1'}""","구현","A-code","BE","  A"`);
    expect(JSON.stringify(board)).toBe(saved);
    expect(board.tasks.every(t => !('number' in t))).toBe(true);
  }
  // Spreadsheets must not turn 1.10 into 1.1 or 1.2 into a date: every number stays a text formula.
  const many = { ...base, tasks: Array.from({ length: 12 }, (_, i) => hierarchyTask(`R${i}`)) };
  const numbers = scheduleCSV(many, calculateSchedule(many))
    .slice(1)
    .split('\r\n')
    .slice(1)
    .map(line => line.split(',')[0]);
  expect(numbers).toEqual(Array.from({ length: 12 }, (_, i) => `"=""1.${i + 1}"""`));
});

test('계층·책임·산출물·완료 기준 충돌은 구체적인 필드명으로 표시한다', { tag: '@scenario-C350' }, () => {
  const board = ensurePlan(hierarchyBoard());
  for (const [field, label] of [
    ['parentId', '상위 업무'],
    ['owner', '책임'],
    ['deliverable', '산출물'],
    ['acceptance', '완료 기준'],
  ] as const) {
    const draft = structuredClone(board),
      latest = structuredClone(board);
    draft.tasks[1][field] = field === 'parentId' ? 'S' : '내 수정';
    latest.tasks[1][field] = field === 'parentId' ? 'T' : '상대 수정';
    expect(() => mergeDraft(board, draft, latest)).toThrow(label);
  }
  const latest = put(board, 'B', 'T');
  expect(() =>
    recoverDraft(
      {
        id: 'draft',
        workspace: 'test',
        base: board,
        data: put(board, 'B', 'S'),
        description: '업무 이동',
        intent: {
          kind: 'row-order',
          item: { kind: 'task', id: 'B', name: 'B', categoryId: 'c' },
          target: 'S',
          after: true,
          placement: 'inside',
          transferId: 'child',
        },
      },
      latest,
    ),
  ).toThrow('상위 업무');
});

function put(board: Board, id: string, parentId: string | null, targetId?: string, after?: boolean) {
  return prepareEdit(
    board,
    placeTask(
      board,
      board.tasks.find(t => t.id === id)!,
      { parentId, categoryId: 'c', targetId, after },
      'A-child',
    ).board,
  );
}

test('미배정 업무 추가는 불필요한 plan 없이 동료의 메모와 충돌 복구된다', { tag: '@scenario-C357' }, () => {
  for (const parentId of [null, 'S']) {
    const base = hierarchyBoard();
    let data = base;
    for (const id of ['new-one', 'new-two']) data = editTask(data, hierarchyTask(id, { parentId }), 'unused').board;
    expect(data.plan).toBeUndefined();
    const latest = structuredClone(base);
    latest.tasks[0].notes = '동료의 메모';
    const merged = recoverDraft({ id: 'draft', workspace: 'test', base, data, description: '업무 추가' }, latest);
    expect(merged.tasks).toHaveLength(base.tasks.length + 2);
    expect(merged.tasks.find(t => t.id === 'A')!.notes).toBe('동료의 메모');
    expect(merged.tasks.find(t => t.id === 'new-one')!.parentId).toBe(parentId);
    expect(calculateSchedule(merged)).toEqual(calculateSchedule(base));
  }
});

test('계층 지정·해제·형제 순서·카테고리 이동은 모든 일정을 보존한다', { tag: '@scenario-C337' }, () => {
  for (const planned of [false, true]) {
    let board = planned ? ensurePlan(hierarchyBoard()) : hierarchyBoard();
    const before = calculateSchedule(board);
    for (const [id, parent, target, after] of [
      ['A', 'S'],
      ['B', 'S'],
      ['B', 'S', 'A', false],
      ['A', null],
      ['S', 'T'],
    ] as const) {
      board = put(board, id, parent, target, after);
      expect(calculateSchedule(board)).toEqual(before);
    }
    const next = editTask(board, { ...board.tasks.find(t => t.id === 'T')!, categoryId: 'other' }, 'unused').board;
    expect(next.tasks.filter(t => ['T', 'S', 'B'].includes(t.id)).every(t => t.categoryId === 'other')).toBe(true);
    expect(calculateSchedule(prepareEdit(board, next))).toEqual(before);
  }
});

test('요약 기간 10/5~14와 63%를 도출하며 저장된 요약 값은 무시한다', { tag: '@scenario-C338' }, () => {
  let board = put(put(hierarchyBoard(), 'A', 'S'), 'B', 'S');
  board = {
    ...board,
    tasks: board.tasks.map(t =>
      t.id === 'S' ? { ...t, progress: 1, status: 'todo', earliestStart: '2090-01-01' } : t,
    ),
  };
  const snapshot = JSON.stringify(board);
  expect(taskRollups(board, calculateSchedule(board)).get('S')).toMatchObject({
    start: '2026-10-05',
    end: '2026-10-14',
    progress: 63,
    leaves: 2,
  });
  expect(JSON.stringify(board)).toBe(snapshot);
  board.tasks.find(t => t.id === 'A')!.assigneeIds = ['p', 'q'];
  expect(taskRollups(board, calculateSchedule(board)).get('S')!.progress).toBe(63);
  board = {
    ...board,
    plan: undefined,
    tasks: [
      hierarchyTask('S'),
      hierarchyTask('X', { parentId: 'S', progress: 20 }),
      hierarchyTask('Y', { parentId: 'S', progress: 50 }),
    ],
  };
  expect(taskRollups(board, {}).get('S')).toEqual({
    progress: 35,
    dates: [],
    start: undefined,
    end: undefined,
    leaves: 2,
    status: 'todo',
  });
});

for (const mode of ['implicit', 'planned', 'partial', 'allocations', 'overlap'])
  test(`첫 하위 만들기는 날짜·배정·시작일·상태를 모두 옮긴다 (${mode})`, { tag: '@scenario-C339' }, () => {
    let board = hierarchyBoard();
    const a = board.tasks[0];
    a.earliestStart = '2026-10-08';
    if (mode === 'planned') board = ensurePlan(board);
    if (mode === 'partial') {
      a.assigneeIds = ['p', 'q'];
      a.participation = [{ personId: 'q', startDay: 2, days: 2 }];
    }
    if (mode === 'allocations') {
      a.assigneeIds = ['p', 'q'];
      a.allocations = [
        { id: 'alloc-p', assigneeIds: ['p'], duration: 5, earliestStart: '2026-10-08' },
        { id: 'alloc-q', assigneeIds: ['q'], duration: 3, earliestStart: '2026-10-12' },
      ];
    }
    if (mode === 'overlap') {
      board.allowOverlap = true;
      a.load = { p: 50 };
    }
    const before = calculateSchedule(board),
      original = structuredClone(board);
    const change = editTask(board, hierarchyTask('new', { parentId: 'A', title: '새 업무' }), 'unused');
    const next = prepareEdit(board, change.board);
    validateLocalBoard(next);
    const schedule = calculateSchedule(next);
    expect(schedule.new).toEqual(before.A);
    delete before.A;
    delete schedule.new;
    expect(schedule).toEqual(before);
    const child = next.tasks.find(t => t.id === 'new')!;
    for (const key of [
      'assigneeIds',
      'duration',
      'allocations',
      'participation',
      'load',
      'progress',
      'earliestStart',
      'status',
    ] as const)
      expect(child[key], key).toEqual(original.tasks[0][key]);
    expect(next.tasks.find(t => t.id === 'A')).toMatchObject({
      assigneeIds: [],
      duration: null,
      earliestStart: '',
      code: 'A-code',
      owner: '책임자',
    });
    expect(change.message).toBe(hierarchyMessages.create('A'));
    expect(board).toEqual(original);
  });

test('기존 업무 이동은 첫 하위 A′와 B 순서로 배정을 보존하고 0단계가 그대로 읽는다', { tag: '@scenario-C340' }, () => {
  const board = hierarchyBoard(),
    original = structuredClone(board),
    before = calculateSchedule(board);
  const change = placeTask(board, board.tasks[1], { parentId: 'A', categoryId: 'c' }, 'A-child');
  const next = prepareEdit(board, change.board),
    after = calculateSchedule(next);
  expect(after['A-child']).toEqual(before.A);
  expect(after.B).toEqual(before.B);
  expect(after.C).toEqual(before.C);
  expect(after.A).toBeUndefined();
  expect(
    taskTree(next)
      .filter(t => t.task.parentId === 'A')
      .map(t => t.task.id),
  ).toEqual(['A-child', 'B']);
  expect(taskRollups(next, after).get('A')).toMatchObject({ start: '2026-10-05', end: '2026-10-14', progress: 63 });
  const child = next.tasks.find(t => t.id === 'A-child')!;
  expect(child).toMatchObject({
    title: 'A',
    type: 'BE',
    categoryId: 'c',
    code: '',
    notes: '',
    status: 'done',
    progress: 100,
  });
  for (const key of ['owner', 'deliverable', 'acceptance']) expect(child).not.toHaveProperty(key);
  const server = JSON.parse(
    execFileSync(
      '.venv/bin/python',
      [
        '-c',
        'import json,sys; from server.scheduler import validate,schedule; b=json.load(sys.stdin); validate(b); print(json.dumps(schedule(b)))',
      ],
      { input: JSON.stringify(next), encoding: 'utf8' },
    ),
  );
  expect(server).toEqual(after);
  expect(change.message).toBe(hierarchyMessages.move('A', 'B'));
  expect(change.savedMessage).toBe(hierarchyMessages.saved('A', 'B'));
  expect(board).toEqual(original);

  // A whole existing subtree from another category follows B after the generated first child.
  const nested = hierarchyBoard();
  nested.tasks[1] = hierarchyTask('B', { categoryId: 'other' });
  nested.tasks.push(hierarchyTask('leaf', { parentId: 'B', categoryId: 'other', assigneeIds: ['p'], duration: 3 }));
  const nestedSchedule = calculateSchedule(nested);
  const moved = placeTask(nested, nested.tasks[1], { parentId: 'A', categoryId: 'c' }, 'first').board;
  expect(
    taskTree(moved)
      .filter(row => row.ancestors.includes('A'))
      .map(row => [row.task.id, row.depth, row.task.categoryId]),
  ).toEqual([
    ['first', 2, 'c'],
    ['B', 2, 'c'],
    ['leaf', 3, 'c'],
  ]);
  expect(calculateSchedule(moved).first).toEqual(nestedSchedule.A);
  expect(calculateSchedule(moved).leaf).toEqual(nestedSchedule.leaf);
  expect(calculateSchedule(moved).C).toEqual(nestedSchedule.C);
  const removed = prepareEdit(moved, deleteTaskTree(moved, 'A'));
  validateLocalBoard(removed);
  expect(removed.tasks.some(t => ['A', 'B', 'leaf', 'first'].includes(t.id))).toBe(false);
  expect(removed.plan?.some(p => ['A', 'B', 'leaf', 'first'].includes(p.taskId))).toBe(false);
});

test('순환·깊이·자동 하위 생성 한도는 변경 전 거절한다', { tag: '@scenario-C341' }, () => {
  let board = hierarchyBoard();
  board = put(put(board, 'S', 'T'), 'B', 'S');
  const original = structuredClone(board);
  expect(() => put(board, 'T', 'B')).toThrow(hierarchyMessages.cycle);
  expect(() => put(board, 'A', 'B')).toThrow(hierarchyMessages.depth);
  expect(board).toEqual(original);
  const full = hierarchyBoard();
  while (full.tasks.length < limits.tasks) full.tasks.push(hierarchyTask(`empty-${full.tasks.length}`));
  expect(() => put(full, 'B', 'A')).toThrow(hierarchyMessages.count);
  expect(full.tasks).toHaveLength(limits.tasks);
});

test('요약 삭제는 자손과 배정을 한 번에 지우고 원본은 되돌리기용으로 보존한다', { tag: '@scenario-C342' }, () => {
  const board = put(put(hierarchyBoard(), 'A', 'S'), 'B', 'S'),
    original = structuredClone(board);
  const next = prepareEdit(board, deleteTaskTree(board, 'S'));
  validateLocalBoard(next);
  expect(next.tasks.map(t => t.id)).toEqual(['C', 'T']);
  expect(next.plan?.some(p => ['S', 'A', 'B'].includes(p.taskId))).toBe(false);
  expect(board).toEqual(original);
});

test('리프·요약 삭제 초안은 동료 변경과 합친 뒤 자손 배정을 한 번 정리한다', { tag: '@scenario-C358' }, () => {
  const base = put(put(hierarchyBoard(), 'A', 'S'), 'B', 'S');
  for (const id of ['A', 'S']) {
    const data = deleteTaskTree(base, id);
    expect(data.plan).toEqual(base.plan);
    const latest = structuredClone(base);
    latest.tasks.find(t => t.id === 'C')!.notes = '동료의 메모';
    const merged = recoverDraft({ id: 'draft', workspace: 'test', base, data, description: '업무 삭제' }, latest);
    validateLocalBoard(merged);
    const removed = id === 'S' ? ['S', 'A', 'B'] : ['A'];
    expect(merged.tasks.some(t => removed.includes(t.id))).toBe(false);
    expect(merged.plan?.some(p => removed.includes(p.taskId))).toBe(false);
    expect(merged.tasks.find(t => t.id === 'C')!.notes).toBe('동료의 메모');
  }
});
