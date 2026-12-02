import { state, write } from './rangeTestHelpers';
import { expect, test, type Page } from './scheduleFixtures';
import { calculateSchedule, createMovePlan, prepareEdit } from '../src/scheduling';
import { withoutAssignment, type Board } from '../src/types';

const fixture = (): Board => ({
  name: '9월 초 배정',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '담당자 A', color: '#5B8DEF' },
    { id: 'b', name: '담당자 B', color: '#AA79D9' },
  ],
  categories: [{ id: 'c', name: '업무' }],
  tasks: [
    {
      id: 'long',
      title: '10일 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['a'],
      duration: 10,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'next',
      title: '다음 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['a'],
      duration: 4,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'other',
      title: '다른 담당자 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['b'],
      duration: 3,
      earliestStart: '2026-09-01',
      notes: '',
    },
    {
      id: 'pending',
      title: '새로 배정할 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: [],
      duration: null,
      earliestStart: '',
      notes: '',
    },
  ],
  leaves: [],
  holidays: [],
  isExample: false,
});
const row = (page: Page, id: string) => page.locator(`.task-row[data-task-id="${id}"]`).first();
async function drag(page: Page, id: string, offset: number) {
  const box = (await row(page, id).locator('.task-bar').first().boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 12 + offset * 42, box.y + 12, { steps: 12 });
}

test.beforeEach(async ({ page, request }) => {
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
  await write(request, fixture());
});

for (const overlap of [false, true])
  test(
    `10일 업무를 화면의 9월 1일로 이동, 다른 사람 보존·새로고침·되돌리기 (${overlap ? '겹침' : '자동'})`,
    { tag: '@scenario-C054' },
    async ({ page, request }) => {
      const data = fixture();
      data.allowOverlap = overlap;
      const before = await write(request, data);
      await page.goto('/workspace/schedule-test');
      await expect(page.getByRole('button', { name: '2026-09-01 업무일 설정', exact: true })).toBeVisible();
      await drag(page, 'long', -4);
      await expect(row(page, 'long')).toHaveAttribute('data-start', '2026-09-01');
      await expect(row(page, 'other')).toHaveAttribute('data-start', before.schedule.other.start);
      expect((await state(request)).revision).toBe(before.revision);
      await page.mouse.up();
      await expect(page.locator('.drag-instruction')).not.toBeVisible();
      const saved = await state(request);
      expect(saved.data.startDate).toBe('2026-09-01');
      expect(saved.schedule.long.start).toBe('2026-09-01');
      expect(saved.schedule.long.dates).toHaveLength(10);
      expect(saved.schedule.other).toEqual(before.schedule.other);
      expect(saved.schedule.next).toEqual(before.schedule.next);
      expect(saved.schedule).toEqual(calculateSchedule(saved.data));
      await page.reload();
      await expect(row(page, 'long')).toHaveAttribute('data-start', '2026-09-01');
      await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
      await page.getByRole('button', { name: '변경 내역', exact: true }).click();
      page.once('dialog', d => d.accept());
      await page.getByRole('button', { name: '되돌리기', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      expect((await state(request)).data).toEqual(before.data);
      expect((await state(request)).schedule).toEqual(before.schedule);
    },
  );

test(
  '새 업무 배정 창에서도 기존 시작일 앞인 9월 2일을 선택하고 기존 일정 유지',
  { tag: '@scenario-C055' },
  async ({ page, request }) => {
    const data = fixture();
    data.allowOverlap = true;
    const before = await write(request, data);
    await page.goto('/workspace/schedule-test');
    await row(page, 'pending').locator('.task-assignment-button').click();
    await page.getByRole('checkbox', { name: '담당자 A', exact: true }).check();
    await page.getByLabel('작업 기간').fill('2');
    await page.locator('.assignment-advanced summary').click();
    const start = page.getByLabel('시작일', { exact: true });
    await start.fill('2026-09-02');
    expect(await start.evaluate((e: HTMLInputElement) => e.validity.valid)).toBeTruthy();
    await expect(page.getByLabel('담당자 A 참여 시작').locator('option:checked')).toHaveText('1일차 · 9.02');
    await page.getByRole('button', { name: '배정하기', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.schedule.pending.dates).toEqual(['2026-09-02', '2026-09-03']);
    for (const id of ['long', 'next', 'other']) expect(saved.schedule[id]).toEqual(before.schedule[id]);
    expect(saved.schedule).toEqual(calculateSchedule(saved.data));
  },
);

test(
  '기존 시작일 앞에서도 공통 휴일·담당자 휴가는 막고 9월 3일은 허용',
  { tag: '@scenario-C056' },
  async ({ page, request }) => {
    const data = fixture();
    data.holidays = [{ date: '2026-09-01', name: '회사 휴무' }];
    data.leaves = [{ id: 'l', personId: 'a', start: '2026-09-02', end: '2026-09-02', label: '휴가' }];
    const before = await write(request, data);
    await page.goto('/workspace/schedule-test');
    for (const [offset, message] of [
      [-4, '휴일에는'],
      [-3, '휴가일에는'],
    ] as const) {
      await drag(page, 'long', offset);
      await expect(page.locator('.drag-instruction')).toContainText(message);
      await page.mouse.up();
      await expect(page.locator('.drag-instruction')).not.toBeVisible();
      expect((await state(request)).revision).toBe(before.revision);
    }
    await drag(page, 'long', -2);
    await expect(row(page, 'long')).toHaveAttribute('data-start', '2026-09-03');
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    expect((await state(request)).data.startDate).toBe('2026-09-03');
  },
);

test('이전 달까지 넓혀도 기존 분할 업무와 부분 참여 날짜는 유지하고 해제 후에도 보존', async ({ request }) => {
  const data = fixture();
  data.tasks[0].assigneeIds.push('b');
  data.tasks[0].participation = [{ personId: 'b', startDay: 3, days: 1 }];
  data.plan = [
    { taskId: 'long', days: 2 },
    { taskId: 'next', days: 2 },
    { taskId: 'long', days: 8 },
    { taskId: 'next', days: 2 },
    { taskId: 'other', days: 3 },
  ];
  const before = await write(request, data);
  let moved = createMovePlan(data, 'other')('2026-08-31');
  const saved = await write(request, moved);
  expect(saved.schedule.other.start).toBe('2026-08-31');
  expect(saved.schedule.long).toEqual(before.schedule.long);
  expect(saved.schedule.next).toEqual(before.schedule.next);
  expect(saved.schedule).toEqual(calculateSchedule(moved));
  moved = prepareEdit(moved, { ...moved, tasks: moved.tasks.map(t => (t.id === 'other' ? withoutAssignment(t) : t)) });
  const unassigned = await write(request, moved);
  expect(unassigned.schedule.long).toEqual(before.schedule.long);
  expect(unassigned.schedule.next).toEqual(before.schedule.next);
});
