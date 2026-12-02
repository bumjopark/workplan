import { expect, test, type Page } from './scheduleFixtures';
import { state, write } from './rangeTestHelpers';
import {
  calculateSchedule,
  createMovePlan,
  ensurePlan,
  resizeScope,
  scopeTask,
  unavailableReason,
} from '../src/scheduling';
import { participationFor, personTaskDates, type Board } from '../src/types';
import { assertSchedule as invariants, assertOthersUnchanged } from './scheduleInvariants';

const fixture = (): Board => ({
  name: '긴 일정 점검',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '담당자 A', color: '#5B8DEF' },
    { id: 'b', name: '담당자 B', color: '#AA79D9' },
  ],
  categories: [{ id: 'c', name: '업무' }],
  tasks: [
    ['before', 4],
    ['moving', 10],
    ['next', 10],
    ['other', 7],
  ].map(([id, duration]) => ({
    id: String(id),
    title: String(id),
    code: '',
    type: 'BE',
    categoryId: 'c',
    assigneeIds: [id === 'other' ? 'b' : 'a'],
    duration: Number(duration),
    earliestStart: '2026-09-07',
    status: 'todo',
    notes: '',
  })),
  leaves: [],
  holidays: [],
  isExample: false,
});
const row = (page: Page, id: string) => page.locator(`.task-row[data-task-id="${id}"]`);
const bar = (page: Page, id: string) => page.locator(`.task-bar[data-task-id="${id}"]`);
async function grab(page: Page, id: string, fragment = 0) {
  await bar(page, id).nth(fragment).scrollIntoViewIfNeeded();
  const r = (await bar(page, id).nth(fragment).boundingBox())!;
  const point = { x: r.x + Math.min(r.width / 2, 130), y: r.y + r.height / 2 };
  expect(
    await bar(page, id)
      .nth(fragment)
      .evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point),
  ).toBe(true);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  return point;
}
const starts = (page: Page) =>
  page
    .locator('.task-row')
    .evaluateAll(rows =>
      Object.fromEntries(
        rows.map(r => [
          (r as HTMLElement).dataset.taskId,
          { start: (r as HTMLElement).dataset.start, end: (r as HTMLElement).dataset.end },
        ]),
      ),
    );

test.beforeEach(async ({ request, page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.clock.setFixedTime(new Date('2026-09-10T12:00:00'));
  await write(request, fixture());
});

test(
  '10일 막대 중간을 잡고 좌우 왕복: 오른쪽은 빈자리 채우기, 왼쪽은 충돌 조정, 원점 복구',
  { tag: '@scenario-C081' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    const original = await state(request);
    const point = await grab(page, 'moving');
    await page.mouse.move(point.x + 42, point.y, { steps: 15 });
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-14');
    await expect(row(page, 'next')).toHaveAttribute('data-start', '2026-09-11');
    await expect(bar(page, 'next')).toHaveCount(2);
    await expect(row(page, 'before')).toHaveAttribute('data-end', '2026-09-10');
    await expect(row(page, 'other')).toHaveAttribute('data-start', '2026-09-07');
    await page.mouse.move(point.x - 42, point.y, { steps: 20 });
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-10');
    await expect(row(page, 'before')).toHaveAttribute('data-start', '2026-09-07');
    await expect(bar(page, 'before')).toHaveCount(2);
    await page.mouse.move(point.x, point.y, { steps: 10 });
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-11');
    await expect(bar(page, 'before')).toHaveCount(1);
    await expect(bar(page, 'next')).toHaveCount(1);
    expect((await state(request)).revision).toBe(original.revision);
    await page.mouse.move(point.x + 42, point.y, { steps: 10 });
    const preview = await starts(page);
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.schedule.next.dates[0]).toBe('2026-09-11');
    expect(saved.schedule.next.dates[1]).toBe('2026-09-28');
    expect(saved.schedule.moving.dates).toHaveLength(10);
    expect(saved.data.tasks.map((t: any) => t.id)).toEqual(fixture().tasks.map(t => t.id));
    expect(
      Object.fromEntries(
        Object.entries(saved.schedule).map(([id, value]: any) => [id, { start: value.start, end: value.end }]),
      ),
    ).toEqual(preview);
    invariants(saved.data, saved.schedule);
    await page.reload();
    await expect.poll(() => starts(page)).toEqual(preview);
  },
);

test(
  '한 번 나뉜 업무의 뒤 조각을 다시 옮겨도 전체 10일을 유지하며 다음 업무가 빈자리 채움',
  { tag: '@scenario-C082' },
  async ({ page, request }) => {
    const board = createMovePlan(fixture(), 'moving')('2026-09-18');
    await write(request, board);
    await page.goto('/workspace/schedule-test');
    const point = await grab(page, 'next', 1);
    await page.mouse.move(point.x + 42, point.y, { steps: 12 });
    await expect(row(page, 'next')).toHaveAttribute('data-start', '2026-09-14');
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-11');
    await expect(bar(page, 'moving')).toHaveCount(2);
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.schedule.next.dates).toHaveLength(10);
    expect(saved.schedule.moving.dates).toHaveLength(10);
    invariants(saved.data, saved.schedule);
  },
);

test(
  '빈자리를 채운 일정은 기간 증감에도 유지하고 업무일 휴가·삭제는 다시 조정',
  { tag: '@scenario-C083' },
  async ({ page, request }) => {
    const board = fixture();
    // These start dates were left behind by the old drag implementation.
    board.tasks[1].earliestStart = '2026-09-11';
    board.tasks[2].earliestStart = '2026-09-25';
    await write(request, createMovePlan(board, 'moving')('2026-09-14'));
    await page.goto('/workspace/schedule-test');
    await bar(page, 'before').click();
    await page.getByRole('button', { name: '기간 하루 줄이기' }).click();
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-14');
    await expect(row(page, 'next')).toHaveAttribute('data-start', '2026-09-11');
    await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-14');
    await page.keyboard.press('Escape');
    await page.locator('.vacation-day[data-date="2026-09-14"]').click();
    await page.getByRole('checkbox', { name: /담당자 A/ }).check();
    await page.getByRole('button', { name: '적용', exact: true }).click();
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-15');
    await page.locator('.vacation-day[data-date="2026-09-14"]').click();
    await page.getByRole('checkbox', { name: /담당자 A/ }).uncheck();
    await page.getByRole('button', { name: '적용', exact: true }).click();
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-14');
    await row(page, 'moving').locator('.task-details-button').click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(row(page, 'next')).toHaveAttribute('data-start', '2026-09-11');
    await expect(row(page, 'next')).toHaveAttribute('data-end', '2026-09-24');
    const saved = await state(request);
    invariants(saved.data, saved.schedule);
  },
);

test('긴 일정·공동 담당자·휴일·휴가에서 연속 이동과 기간 변경의 불변 조건 및 서버 일치', async ({ request }) => {
  let board = fixture();
  board.people.push({ id: 'c', name: '담당자 C', color: '#43A58F' });
  board.tasks.push(
    { ...board.tasks[0], id: 'shared', assigneeIds: ['a', 'b'], duration: 7 },
    { ...board.tasks[0], id: 'b-last', assigneeIds: ['b'], duration: 10 },
    { ...board.tasks[0], id: 'untouched', assigneeIds: ['c'], duration: 20 },
  );
  board.holidays = [
    { date: '2026-09-24', name: '휴일' },
    { date: '2026-09-25', name: '휴일' },
  ];
  board.leaves = [
    { id: 'a-leave', personId: 'a', start: '2026-09-16', end: '2026-09-18', label: '연차' },
    { id: 'b-leave', personId: 'b', start: '2026-09-10', end: '2026-09-11', label: '연차' },
  ];
  expect(calculateSchedule(ensurePlan(board))).toEqual(calculateSchedule(board));
  const untouched = calculateSchedule(board).untouched;
  for (let index = 0; index < 45; index++) {
    const before = board,
      task = board.tasks[index % 6],
      person = task.assigneeIds[index % task.assigneeIds.length];
    const date = `2026-09-${String(7 + (index % 23)).padStart(2, '0')}`;
    if (!unavailableReason(board, scopeTask(task, [person]), date))
      board = createMovePlan(board, task.id, [person])(date);
    const days = 1 + ((index * 7) % 20);
    board = resizeScope(
      board,
      task.id,
      [person],
      days -
        participationFor(
          board.tasks.find(t => t.id === task.id)!,
          person,
        ).days,
    );
    const preview = calculateSchedule(board);
    invariants(board, preview);
    assertOthersUnchanged(before, board, [person]);
    expect(
      personTaskDates(
        board.tasks.find(t => t.id === task.id)!,
        preview[task.id],
        person,
      ),
    ).toHaveLength(days);
    expect(preview.untouched).toEqual(untouched);
    expect((await write(request, board)).schedule).toEqual(preview);
  }
});

test(
  '드래그로 재배치한 일정의 상세 날짜 편집·되돌리기·JSON 복원',
  { tag: '@scenario-C084' },
  async ({ page, request }) => {
    const board = createMovePlan(fixture(), 'moving')('2026-09-28');
    const originalSchedule = calculateSchedule(board);
    await write(request, board);
    await page.goto('/workspace/schedule-test');
    await row(page, 'moving').locator('.task-details-button').click();
    await expect(page.getByLabel('시작일', { exact: true })).toHaveCount(0);
    await page.getByLabel('메모').fill('분할 일정은 유지');
    await page.getByRole('button', { name: '변경 사항 저장' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).schedule).toEqual(originalSchedule);
    await row(page, 'moving').locator('.task-assignment-button').click();
    await page.locator('.assignment-advanced summary').click();
    await expect(page.getByLabel('시작일', { exact: true })).toHaveValue('2026-09-28');
    await page.getByLabel('시작일', { exact: true }).fill('2026-09-29');
    await page.getByRole('button', { name: '배정 변경', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(row(page, 'moving')).toHaveAttribute('data-start', '2026-09-29');
    let saved = await state(request);
    // A dated reassignment preserves the existing prefix and leaves Sep 28 vacant.
    expect(saved.schedule.next.dates).toEqual([
      '2026-09-11',
      '2026-09-14',
      '2026-09-15',
      '2026-09-16',
      '2026-09-17',
      '2026-09-18',
      '2026-09-21',
      '2026-09-22',
      '2026-09-23',
      '2026-09-24',
    ]);
    await page.getByRole('button', { name: '일정표 메뉴' }).click();
    await page.getByRole('button', { name: '변경 내역' }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: '되돌리기', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).schedule).toEqual(originalSchedule);
    await page.getByRole('button', { name: '일정표 메뉴' }).click();
    await page.getByRole('button', { name: '프로젝트 설정' }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('input[type="file"]').setInputFiles({
      name: 'split-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(saved.data)),
    });
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).schedule).toEqual(saved.schedule);
  },
);

test('모든 목표 칸: 오른쪽은 빈자리 채우기, 왼쪽은 충돌만 조정', () => {
  const original = fixture();
  const expected = calculateSchedule({ ...original, tasks: [{ ...original.tasks[0], id: 'all', duration: 24 }] }).all
    .dates;
  for (const target of expected.slice(0, 15)) {
    const moved = createMovePlan(original, 'moving')(target);
    const result = calculateSchedule(moved);
    expect(result.moving.start).toBe(target);
    const days = moved.tasks
      .filter(t => t.assigneeIds.includes('a'))
      .flatMap(t => result[t.id].dates)
      .sort();
    const initial = calculateSchedule(original);
    if (target > '2026-09-11') expect(days).toEqual(expected);
    else
      for (const id of ['before', 'next', 'other'])
        result[id].dates.forEach((date, index) => expect(date >= initial[id].dates[index]).toBe(true));
    assertOthersUnchanged(original, moved, ['a']);
    invariants(moved, result);
  }
});

test(
  '다른 사람이 툴팁을 보고 있는 업무를 삭제해도 화면이 정상 유지됨',
  { tag: '@scenario-C085' },
  async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/workspace/schedule-test');
    await bar(page, 'moving').hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
    const current = await state(request);
    current.data.tasks = current.data.tasks.filter((t: any) => t.id !== 'moving');
    await write(request, current.data);
    await expect(row(page, 'moving')).toHaveCount(0, { timeout: 7000 });
    await expect(page.getByRole('tooltip')).not.toBeVisible();
    await expect(row(page, 'next')).toHaveAttribute('data-start', '2026-09-11');
    expect(errors).toEqual([]);
  },
);

test('잘못된 JSON 복원은 저장되지 않고 연결 상태도 유지', { tag: '@scenario-C086' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  const before = await state(request);
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: '프로젝트 설정' }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('input[type="file"]').setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ tasks: [], people: [] })),
  });
  await expect(page.getByRole('alert')).toContainText('일정 데이터 형식');
  await expect(page.locator('.sync-status')).not.toHaveClass(/offline/);
  expect((await state(request)).revision).toBe(before.revision);
});
