import { expect, test, type Page } from './scheduleFixtures';
import { state, write } from './rangeTestHelpers';
import { createMovePlan } from '../src/scheduling';
import { personTaskDates, type Board } from '../src/types';
import { assertSchedule } from './scheduleInvariants';

const initial = (): Board => ({
  name: '드래그 테스트',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '최지우', color: '#5B8DEF' },
    { id: 'b', name: '이도윤', color: '#AA79D9' },
  ],
  categories: [{ id: 'cat', name: '서비스 공통' }],
  tasks: ['first', 'second', 'other'].map(id => ({
    id,
    title: id,
    code: '',
    type: 'BE',
    categoryId: 'cat',
    assigneeIds: [id === 'other' ? 'b' : 'a'],
    duration: 2,
    earliestStart: '2026-09-07',
    status: 'todo',
    notes: '',
  })),
  leaves: [],
  holidays: [],
  isExample: false,
});
const bar = (page: Page, id: string) => page.locator(`.task-bar[data-task-id="${id}"]`).first();
const row = (page: Page, id: string) => page.locator(`.task-row[data-task-id="${id}"]`).first();
async function drag(page: Page, id: string, days: number) {
  const rect = (await bar(page, id).boundingBox())!;
  const x = rect.x + Math.min(15, rect.width / 2),
    y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + days * 42, y, { steps: 10 });
}

test.beforeEach(async ({ request, page }) => {
  await page.clock.setFixedTime(new Date('2026-09-10T12:00:00'));
  await write(request, initial());
});

test(
  '왼쪽은 상세 편집, 막대는 빠른 메뉴에서 기간 증감과 뒤 일정 조정',
  { tag: '@scenario-C047' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await row(page, 'first').locator('.task-details-button').click();
    await expect(page.getByLabel('업무명')).toBeVisible();
    await page.keyboard.press('Escape');
    await bar(page, 'first').click();
    const popup = page.getByRole('dialog', { name: '일정 조정' });
    await expect(popup).toBeVisible();
    await expect(popup.locator('input')).toHaveCount(0);
    await popup.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect(popup.locator('.schedule-quick-controls strong')).toContainText('3');
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-10');
    await expect(row(page, 'other')).toHaveAttribute('data-start', '2026-09-07');
    await popup.getByRole('button', { name: '기간 하루 줄이기' }).click();
    await expect(popup.locator('.schedule-quick-controls strong')).toContainText('2');
    await popup.getByRole('button', { name: '기간 하루 줄이기' }).click();
    await expect(popup.getByRole('button', { name: '기간 하루 줄이기' })).toBeDisabled();
    // Shortening preserves the successor's date after the earlier extension.
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-10');
    await page.keyboard.press('Escape');
    await expect(popup).not.toBeVisible();
    const saved = await state(request);
    expect(saved.data.tasks[0].duration).toBe(1);
    await row(page, 'first').locator('.task-details-button').click();
    await expect(page.getByLabel('업무명')).toBeVisible();
  },
);

test(
  '오른쪽 막대 이동: 뒤 업무가 빈자리를 채우고 드롭할 때만 저장',
  { tag: '@scenario-C048' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    const before = await state(request);
    await bar(page, 'first').click();
    await page.getByRole('button', { name: '옮기기', exact: true }).click();
    await expect(page.locator('.drag-instruction')).toContainText('막대를 잡고');
    await drag(page, 'first', 4);
    await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-11');
    await expect(row(page, 'first')).toHaveAttribute('data-end', '2026-09-14');
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-07');
    await expect(row(page, 'other')).toHaveAttribute('data-start', '2026-09-07');
    await expect(page.locator('.drag-instruction')).toContainText('다른 업무 1개 조정');
    expect((await state(request)).revision).toBe(before.revision);
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.revision).toBe(before.revision + 1);
    expect(saved.schedule.first.dates).toEqual(['2026-09-11', '2026-09-14']);
    expect(saved.schedule.second.dates).toEqual(['2026-09-07', '2026-09-08']);
    await page.reload();
    await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-11');
  },
);

test('직접 드래그로 앞에 끼워 넣으면 기존 업무를 뒤로 미룸', { tag: '@scenario-C049' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  await drag(page, 'second', -2);
  await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-07');
  await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-09');
  await page.mouse.up();
  await expect(page.locator('.drag-instruction')).not.toBeVisible();
  const saved = await state(request);
  expect(saved.data.tasks.map((t: any) => t.id)).toEqual(['first', 'second', 'other']);
  expect(saved.data.plan![0].taskId).toBe('second');
  expect(saved.schedule.first.start).toBe('2026-09-09');
});

test(
  '휴일·담당자 휴가에 드롭 불가, Esc와 표 밖 드롭은 원래 일정 보존',
  { tag: '@scenario-C050' },
  async ({ page, request }) => {
    const current = await state(request);
    current.data.holidays = [{ date: '2026-09-09', name: '휴무' }];
    current.data.leaves = [{ id: 'leave', personId: 'a', start: '2026-09-10', end: '2026-09-10', label: '연차' }];
    await write(request, current.data);
    const before = await state(request);
    await page.goto('/workspace/schedule-test');
    for (const [days, message] of [
      [2, '휴일에는'],
      [3, '휴가일에는'],
    ] as const) {
      await drag(page, 'first', days);
      await expect(page.locator('.drag-instruction')).toContainText(message);
      await page.mouse.up();
      await expect(page.locator('.drag-instruction')).not.toBeVisible();
      expect((await state(request)).revision).toBe(before.revision);
    }
    await drag(page, 'first', 4);
    await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-11');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-07');
    await drag(page, 'first', 4);
    await page.mouse.move(900, 30);
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    expect((await state(request)).revision).toBe(before.revision);
  },
);

test('미리보기 중 다른 사람의 저장이 있어도 덮어쓰지 않음', { tag: '@scenario-C051' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  await drag(page, 'first', 4);
  const current = await state(request);
  current.data.tasks[2].title = '다른 사람이 수정한 이름';
  await write(request, current.data);
  await page.waitForTimeout(3200);
  await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-11');
  await page.mouse.up();
  await expect(page.locator('.drag-instruction')).not.toBeVisible();
  await expect(page.getByText('다른 사람이 먼저 수정해 저장되지 않았어요.', { exact: false })).toBeVisible();
  await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-07');
  await expect(row(page, 'other')).toContainText('다른 사람이 수정한 이름');
  const saved = await state(request);
  expect(saved.revision).toBe(current.revision + 1);
});

test('공동 업무와 여러 휴무가 있는 이동 계획도 서버 계산과 일치', async ({ request }) => {
  const board = initial();
  board.tasks.push({ ...board.tasks[0], id: 'shared', assigneeIds: ['a', 'b'], duration: 7 });
  board.tasks.push({ ...board.tasks[0], id: 'last', duration: 4, earliestStart: '2026-09-21' });
  board.holidays = [
    { date: '2026-09-09', name: '휴무' },
    { date: '2026-09-15', name: '공휴일' },
  ];
  board.leaves = [
    { id: 'leave-a', personId: 'a', start: '2026-09-10', end: '2026-09-11', label: '휴가' },
    { id: 'leave-b', personId: 'b', start: '2026-09-16', end: '2026-09-18', label: '휴가' },
  ];
  for (const candidate of [
    board,
    createMovePlan(board, 'first')('2026-09-14'),
    createMovePlan(board, 'shared')('2026-09-07'),
    createMovePlan(board, 'last')('2026-09-08'),
  ]) {
    const current = await state(request);
    const response = await request.put('/api/state?workspace=schedule-test', {
      data: { revision: current.revision, data: candidate },
    });
    expect(response.ok()).toBeTruthy();
    const saved = await response.json();
    assertSchedule(candidate, saved.schedule);
    for (const task of candidate.tasks) {
      // A joint task's union can span more dates after its people move apart.
      // Each person's original work days must still be preserved.
      for (const person of task.assigneeIds)
        expect(personTaskDates(task, saved.schedule[task.id], person)).toHaveLength(
          board.tasks.find(t => t.id === task.id)!.duration!,
        );
    }
  }
});

test(
  '휴가로 나뉜 막대의 뒤 조각을 잡아도 전체 근무일이 함께 이동',
  { tag: '@scenario-C052' },
  async ({ page, request }) => {
    const current = await state(request);
    current.data.tasks[0].duration = 7;
    current.data.leaves = [{ id: 'leave', personId: 'a', start: '2026-09-08', end: '2026-09-08', label: '휴가' }];
    await write(request, current.data);
    await page.goto('/workspace/schedule-test');
    const fragments = page.locator('.task-bar[data-task-id="first"]');
    await expect(fragments).toHaveCount(2);
    const rect = (await fragments.nth(1).boundingBox())!;
    await page.mouse.move(rect.x + 12, rect.y + rect.height / 2);
    await page.mouse.down();
    await page.mouse.move(rect.x + 12 + 84, rect.y + rect.height / 2, { steps: 10 });
    await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-09');
    await expect(row(page, 'first')).toHaveAttribute('data-end', '2026-09-17');
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.data.tasks.find((t: any) => t.id === 'first')!.duration).toBe(7);
    expect(saved.schedule.first.dates).toEqual([
      '2026-09-09',
      '2026-09-10',
      '2026-09-11',
      '2026-09-14',
      '2026-09-15',
      '2026-09-16',
      '2026-09-17',
    ]);
  },
);

test('드래그 중 화면 가장자리에서 가로 자동 스크롤과 취소', { tag: '@scenario-C053' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  const before = await state(request);
  await drag(page, 'first', 1);
  const rect = (await bar(page, 'first').boundingBox())!;
  await page.mouse.move(page.viewportSize()!.width - 8, rect.y + rect.height / 2, { steps: 5 });
  await expect.poll(() => page.locator('.timeline').evaluate(el => el.scrollLeft)).toBeGreaterThan(40);
  await expect(row(page, 'first')).not.toHaveAttribute('data-start', '2026-09-07');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.drag-instruction')).not.toBeVisible();
  await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-07');
  expect((await state(request)).revision).toBe(before.revision);
});
