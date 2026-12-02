import { expect, test, type Page } from './scheduleFixtures';
import { state, write } from './rangeTestHelpers';
import type { Board } from '../src/types';

const initial = (): Board => ({
  name: '생성과 배정',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '최지우', color: '#5B8DEF' },
    { id: 'b', name: '이도윤', color: '#AA79D9' },
  ],
  categories: [{ id: 'c', name: '서비스' }],
  tasks: [
    {
      id: 'pending',
      title: '해야 할 업무',
      code: 'P-1',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: [],
      duration: null,
      earliestStart: '',
      notes: '보존할 메모',
    },
    ...['first', 'second', 'other'].map(id => ({
      id,
      title: id,
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: [id === 'other' ? 'b' : 'a'],
      duration: 2,
      earliestStart: '2026-09-07',
      status: 'todo' as const,
      notes: '',
    })),
  ],
  leaves: [],
  holidays: [],
  isExample: false,
});
const row = (page: Page, id: string) => page.locator(`.task-row[data-task-id="${id}"]`).first();
const assign = (page: Page, id: string) => row(page, id).locator('.task-assignment-button').click();

test.beforeEach(async ({ request, page }) => {
  await page.clock.setFixedTime(new Date('2026-09-10T12:00:00'));
  await write(request, initial());
});

test(
  '업무 정보만 여러 개 생성하고 배정 없는 목록·새로고침·CSV에 보존',
  { tag: '@scenario-C001' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await page.getByLabel('담당자 필터').selectOption('a');
    for (const title of ['나중에 맡길 업무 1', '나중에 맡길 업무 2']) {
      await page.getByRole('button', { name: '업무 추가', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel('진행 상태')).toHaveCount(0);
      await expect(dialog.getByLabel('시작일')).toHaveCount(0);
      await expect(dialog.getByLabel('작업 기간')).toHaveCount(0);
      // The only checkbox is the milestone choice; no assignee is picked here.
      await expect(dialog.getByRole('checkbox')).toHaveCount(1);
      await expect(dialog.getByRole('checkbox', { name: '마일스톤 (날짜 하나 · 기간 0일)' })).not.toBeChecked();
      await dialog.getByLabel('업무명').fill(title);
      await dialog.getByRole('button', { name: '업무 추가', exact: true }).click();
      await expect(dialog).not.toBeVisible();
      await expect(page.locator('.task-info').filter({ hasText: title })).toBeVisible();
    }
    await expect(page.getByLabel('담당자 필터')).toHaveValue('all');
    await page.reload();
    const saved = await state(request);
    const added = saved.data.tasks.filter((t: any) => t.title.startsWith('나중에 맡길'));
    expect(added).toHaveLength(2);
    for (const task of added) {
      expect(task.assigneeIds).toEqual([]);
      expect(task.duration).toBeNull();
      expect(task.earliestStart).toBe('');
      expect(task).not.toHaveProperty('status');
      expect(saved.schedule).not.toHaveProperty(task.id);
    }
    await expect(page.locator('.task-info')).toHaveCount(6);
    await expect(page.locator('.task-bar')).toHaveCount(3);
    await page.getByRole('button', { name: '내보내기' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /일정 CSV 다운로드/ }).click();
    const stream = await (await downloadPromise).createReadStream();
    let csv = '';
    for await (const chunk of stream!) csv += chunk.toString();
    expect(csv).toContain('나중에 맡길 업무 1');
    expect(csv).not.toContain('"상태"');
  },
);

test(
  '이름만 있는 업무에 사람과 일수만 배정하고 해제 후 다른 담당자에게 재배정',
  { tag: '@scenario-C002' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await page.getByLabel('담당자 필터').selectOption('__unassigned');
    await assign(page, 'pending');
    await page.getByRole('checkbox', { name: '최지우' }).check();
    await page.getByLabel('작업 기간').fill('3');
    await page.getByRole('button', { name: '배정하기', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.getByLabel('담당자 필터')).toHaveValue('all');
    await expect(row(page, 'pending')).toHaveAttribute('data-start', '2026-09-11');
    await expect(row(page, 'pending')).toHaveAttribute('data-end', '2026-09-15');
    await page.locator('.task-bar[data-task-id="first"]').click();
    await page.getByRole('button', { name: '배정 해제', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(row(page, 'first')).toHaveAttribute('data-start', '');
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-07');
    await expect(row(page, 'pending')).toHaveAttribute('data-start', '2026-09-09');
    let saved = await state(request);
    expect(saved.data.tasks).toHaveLength(4);
    expect(saved.data.tasks.find((t: any) => t.id === 'first')!.duration).toBeNull();
    expect(saved.data.tasks.find((t: any) => t.id === 'pending')!.notes).toBe('보존할 메모');
    expect(saved.data.plan!.some((p: any) => p.taskId === 'first')).toBeFalsy();
    await assign(page, 'first');
    await page.getByRole('checkbox', { name: '이도윤' }).check();
    await expect(page.getByLabel('작업 기간')).toHaveValue('');
    await page.getByLabel('작업 기간').fill('2');
    await page.getByRole('button', { name: '배정하기', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-09');
    saved = await state(request);
    expect(saved.data.tasks.find((t: any) => t.id === 'first')!.assigneeIds).toEqual(['b']);
    await page.reload();
    await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-09');
  },
);

test('미배정 행이 섞인 드래그와 분할된 일정 전체 배정 해제', { tag: '@scenario-C003' }, async ({ page, request }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/workspace/schedule-test');
  const bar = page.locator('.task-bar[data-task-id="first"]');
  const r = (await bar.boundingBox())!;
  // Move one cell right: second fills 9/7, then resumes after first.
  await page.mouse.move(r.x + 12, r.y + 12);
  await page.mouse.down();
  await page.mouse.move(r.x + 54, r.y + 12, { steps: 10 });
  await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-08');
  await expect(row(page, 'second').locator('.task-bar')).toHaveCount(2);
  await page.mouse.up();
  await expect(page.locator('.drag-instruction')).not.toBeVisible();
  await row(page, 'second').locator('.task-bar').last().click();
  await page.getByRole('button', { name: '배정 해제', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(row(page, 'second').locator('.task-bar')).toHaveCount(0);
  await expect(row(page, 'first')).toHaveAttribute('data-start', '2026-09-07');
  await expect(row(page, 'pending')).toHaveAttribute('data-start', '');
  const saved = await state(request);
  expect(saved.data.plan!.some((p: any) => p.taskId === 'second' || p.taskId === 'pending')).toBeFalsy();
  expect(saved.data.tasks).toHaveLength(4);
  expect(errors).toEqual([]);
});

test(
  '공동 업무에서 한 담당자만 해제해도 다른 담당자의 배정은 유지',
  { tag: '@scenario-C004' },
  async ({ page, request }) => {
    const current = await state(request);
    current.data.tasks[0].assigneeIds = ['a', 'b'];
    current.data.tasks[0].duration = 2;
    await write(request, current.data);
    await page.goto('/workspace/schedule-test');
    await row(page, 'pending').locator('.task-bar').first().click();
    await page.getByRole('button', { name: '인원·투입일수', exact: true }).click();
    await page.getByRole('checkbox', { name: '최지우' }).uncheck();
    await page.getByRole('button', { name: '배정 변경', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.data.tasks[0].assigneeIds).toEqual(['b']);
    expect(saved.schedule.pending.dates).toEqual(['2026-09-07', '2026-09-08']);
    expect(saved.schedule.first.start).toBe('2026-09-07');
    expect(saved.schedule.other.start).toBe('2026-09-09');
  },
);

test('담당자와 카테고리가 하나도 없어도 업무명만으로 생성', { tag: '@scenario-C005' }, async ({ page, request }) => {
  const current = await state(request);
  current.data.people = [];
  current.data.tasks = [];
  current.data.categories = [];
  await write(request, current.data);
  await page.goto('/workspace/schedule-test');
  await page.getByRole('button', { name: '업무 추가', exact: true }).first().click();
  await page.getByLabel('업무명').fill('먼저 적어 놓는 일');
  await page.getByRole('dialog').getByRole('button', { name: '업무 추가', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const saved = await state(request);
  expect(saved.data.tasks).toHaveLength(1);
  expect(saved.schedule).toEqual({});
  expect(saved.data.categories[0].name).toBe('일반');
  await page.locator('.task-assignment-button').click();
  await expect(page.getByRole('button', { name: '배정하기', exact: true })).toBeDisabled();
  await expect(page.getByRole('dialog')).toContainText('담당자를 추가해 주세요');
});

test(
  '모든 담당자를 제거해도 업무는 미배정으로 남고 담당자 보기에서 접근 가능',
  { tag: '@scenario-C006' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await page.getByRole('button', { name: '담당자 관리', exact: true }).click();
    for (const name of ['최지우', '이도윤']) {
      await page.getByRole('button', { name: `${name} 삭제`, exact: true }).click();
      await expect(page.getByLabel('업무를 넘길 담당자')).toHaveValue('__unassigned');
      await page.getByRole('button', { name: '제거 적용', exact: true }).click();
    }
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.data.people).toEqual([]);
    expect(saved.data.tasks).toHaveLength(4);
    expect(saved.schedule).toEqual({});
    await page.locator('.grouping-select').selectOption('people');
    await expect(page.locator('.group-toggle')).toContainText('미배정');
    await expect(page.locator('.task-info')).toHaveCount(4);
  },
);

test(
  '모바일 배정 창은 선택 항목을 펼쳐도 화면 안에 있고 날짜 없이 배정 가능',
  { tag: '@scenario-C007' },
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/workspace/schedule-test');
    await assign(page, 'pending');
    await page.getByRole('checkbox', { name: '최지우' }).check();
    await page.getByLabel('작업 기간').fill('2');
    await page.locator('.assignment-advanced summary').click();
    await expect(page.getByLabel('시작일', { exact: true })).toHaveValue('');
    const rect = (await page.locator('.calendar-popover').boundingBox())!;
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(390);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(844);
    await page.getByRole('button', { name: '배정하기', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(row(page, 'pending')).toHaveAttribute('data-start', '2026-09-11');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  },
);

test(
  '업무 배정 중 다른 사람이 수정하면 기존 변경을 덮어쓰지 않음',
  { tag: '@scenario-C008' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await assign(page, 'pending');
    await page.getByRole('checkbox', { name: '최지우' }).check();
    await page.getByLabel('작업 기간').fill('3');
    const current = await state(request);
    current.data.tasks[0].notes = '다른 사람이 남긴 메모';
    await write(request, current.data);
    await page.getByRole('button', { name: '배정하기', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('다른 사람이 먼저 수정');
    const saved = await state(request);
    expect(saved.data.tasks[0].notes).toBe('다른 사람이 남긴 메모');
    expect(saved.schedule.pending).toBeUndefined();
    expect(saved.data.tasks[0].assigneeIds).toEqual([]);
  },
);
