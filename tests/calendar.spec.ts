import { createOwnedWorkspace } from './productHelpers';
import { expect, test } from './scheduleFixtures';
import type { Board, Task } from '../src/types';
import { state, write } from './rangeTestHelpers';

const task = (id: string, person: string): Task => ({
  id,
  title: id,
  code: '',
  type: 'BE',
  categoryId: 'cat',
  assigneeIds: [person],
  duration: 2,
  earliestStart: '2026-09-07',
  status: 'todo',
  notes: '',
});
const initial = (): Board => ({
  name: '달력 테스트',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '최지우', color: '#5B8DEF' },
    { id: 'b', name: '이도윤', color: '#AA79D9' },
  ],
  categories: [{ id: 'cat', name: '서비스 공통' }],
  tasks: [task('first', 'a'), task('second', 'a'), task('other', 'b')],
  leaves: [],
  holidays: [],
  isExample: false,
});

test.beforeEach(async ({ request, page }) => {
  await page.clock.setFixedTime(new Date('2026-09-10T12:00:00'));
  await write(request, initial());
});

test(
  '날짜 클릭으로 휴일 지정·회색 열·전체 업무 차단 및 업무일 복구',
  { tag: '@scenario-C022' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await page.getByRole('button', { name: '2026-09-08 업무일 설정', exact: true }).click();
    const popover = page.locator('.calendar-popover');
    await popover.getByLabel('휴일 이름').fill('회사 창립기념일');
    await popover.getByRole('button', { name: /^휴일/ }).click();
    await expect(popover).not.toBeVisible();
    await expect(page.getByRole('button', { name: '2026-09-08 휴일 설정', exact: true })).toHaveClass(/is-holiday/);
    await expect(page.locator('.vacation-day[data-date="2026-09-08"]')).toBeDisabled();
    const column = page.locator('.closed-day-column[data-date="2026-09-08"]');
    await expect(column).toBeVisible();
    expect((await column.boundingBox())!.height).toBeGreaterThan(700);
    let saved = await state(request);
    expect(saved.data.holidays).toEqual([{ date: '2026-09-08', name: '회사 창립기념일' }]);
    expect(saved.schedule.first.dates).toEqual(['2026-09-07', '2026-09-09']);
    expect(saved.schedule.other.dates).toEqual(['2026-09-07', '2026-09-09']);
    expect(saved.schedule.second.start).toBe('2026-09-10');
    expect(Object.values(saved.schedule).every((s: any) => !s.dates.includes('2026-09-08'))).toBeTruthy();
    await page.getByRole('button', { name: '2026-09-08 휴일 설정', exact: true }).click();
    await popover.getByRole('button', { name: /^업무일/ }).click();
    await expect(popover).not.toBeVisible();
    await expect(column).toHaveCount(0);
    await expect(page.locator('.vacation-day[data-date="2026-09-08"]')).toBeEnabled();
    saved = await state(request);
    expect(saved.data.holidays).toEqual([]);
    expect(saved.schedule.second.start).toBe('2026-09-09');
  },
);

test('맨 위 휴가 칸에서 여러 명의 하루 휴가 추가 및 제거', { tag: '@scenario-C023' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  const cell = page.locator('.vacation-day[data-date="2026-09-08"]');
  await cell.click();
  const popover = page.locator('.calendar-popover');
  await popover.getByRole('checkbox', { name: /최지우/ }).check();
  await popover.getByRole('button', { name: '적용', exact: true }).click();
  await expect(popover).not.toBeVisible();
  await expect(cell).toContainText('최지우');
  let saved = await state(request);
  expect(saved.schedule.first.dates).toEqual(['2026-09-07', '2026-09-09']);
  expect(saved.schedule.other.dates).toEqual(['2026-09-07', '2026-09-08']);
  await cell.click();
  await popover.getByRole('checkbox', { name: /이도윤/ }).check();
  await popover.getByRole('button', { name: '적용', exact: true }).click();
  await expect(popover).not.toBeVisible();
  await expect(cell).toContainText('최지우');
  await expect(cell).toContainText('이도윤');
  saved = await state(request);
  expect(saved.data.leaves).toHaveLength(2);
  expect(saved.schedule.other.dates).toEqual(['2026-09-07', '2026-09-09']);
  await cell.click();
  await popover.getByRole('checkbox', { name: /최지우/ }).uncheck();
  await popover.getByRole('checkbox', { name: /이도윤/ }).uncheck();
  await popover.getByRole('button', { name: '적용', exact: true }).click();
  await expect(popover).not.toBeVisible();
  saved = await state(request);
  expect(saved.data.leaves).toEqual([]);
  expect(saved.schedule.second.start).toBe('2026-09-09');
});

test('연속 휴가 중 하루를 취소해도 앞뒤 휴가는 보존', { tag: '@scenario-C024' }, async ({ page, request }) => {
  const original = await state(request);
  original.data.leaves = [{ id: 'long', personId: 'a', start: '2026-09-07', end: '2026-09-11', label: '여름휴가' }];
  await write(request, original.data);
  await page.goto('/workspace/schedule-test');
  await page.locator('.vacation-day[data-date="2026-09-09"]').click();
  const popover = page.locator('.calendar-popover');
  await popover.getByRole('checkbox', { name: /최지우/ }).uncheck();
  await popover.getByRole('button', { name: '적용', exact: true }).click();
  await expect(popover).not.toBeVisible();
  const saved = await state(request);
  expect(saved.data.leaves.map((l: any) => [l.start, l.end, l.label])).toEqual([
    ['2026-09-07', '2026-09-08', '여름휴가'],
    ['2026-09-10', '2026-09-11', '여름휴가'],
  ]);
  expect(saved.schedule.first.dates).toEqual(['2026-09-09', '2026-09-14']);
  await expect(page.locator('.vacation-day[data-date="2026-09-08"]')).toContainText('최지우');
  await expect(page.locator('.vacation-day[data-date="2026-09-10"]')).toContainText('최지우');
  await expect(page.locator('.vacation-day[data-date="2026-09-09"] .vacation-chip')).toHaveCount(0);
});

test(
  '워크스페이스별 담당자 추가·업무 이관 후 제거가 다른 공간에 영향을 주지 않음',
  { tag: '@scenario-C025' },
  async ({ page, request }) => {
    const created = await createOwnedWorkspace(request, '담당자 독립 확인');
    const original = await state(request);
    original.data.leaves = [{ id: 'leave', personId: 'a', start: '2026-09-08', end: '2026-09-08', label: '연차' }];
    original.data.tasks.push({ ...task('shared', 'a'), assigneeIds: ['a', 'b'] });
    await write(request, original.data);
    await page.goto('/workspace/schedule-test');
    await page.getByRole('button', { name: '담당자 관리', exact: true }).click();
    await page.getByRole('button', { name: '담당자 추가' }).click();
    await page.getByLabel('팀원 3 이름').fill('김예진');
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await page.getByLabel('담당자 필터').selectOption('a');
    await page.getByRole('button', { name: '담당자 관리', exact: true }).click();
    await page.getByRole('button', { name: '최지우 삭제' }).click();
    await page.getByLabel('업무를 넘길 담당자').selectOption('b');
    await page.getByRole('button', { name: '제거 적용' }).click();
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.data.people.map((p: any) => p.name)).toEqual(['이도윤', '김예진']);
    expect(saved.data.tasks).toHaveLength(4);
    await expect(page.getByLabel('담당자 필터')).toHaveValue('all');
    await expect(page.locator('.task-info')).toHaveCount(4);
    expect(saved.data.tasks.every((t: any) => t.assigneeIds.length === 1 && t.assigneeIds[0] === 'b')).toBeTruthy();
    expect(saved.data.leaves).toEqual([]);
    const other = await (await request.get(`/api/state?workspace=${created.workspaceId}`)).json();
    expect(other.data.people).toEqual([]);
    expect(other.revision).toBe(1);
  },
);

test('모바일 날짜 메뉴 위치와 화면 넘침 확인', { tag: '@scenario-C026' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/workspace/schedule-test');
  await page.getByRole('button', { name: '2026-09-01 업무일 설정', exact: true }).click();
  const popup = await page.locator('.calendar-popover').boundingBox();
  expect(popup!.x).toBeGreaterThanOrEqual(0);
  expect(popup!.x + popup!.width).toBeLessThanOrEqual(390);
  expect(popup!.y + popup!.height).toBeLessThanOrEqual(844);
  await page.keyboard.press('Escape');
  await expect(page.locator('.calendar-popover')).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
