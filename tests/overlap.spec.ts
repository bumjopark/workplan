import { state, write } from './rangeTestHelpers';
import { createOwnedWorkspace } from './productHelpers';
import { expect, test, type Page } from './scheduleFixtures';
import { calculateSchedule, createMovePlan, prepareEdit, setOverlapMode } from '../src/scheduling';
import type { Board } from '../src/types';

const fixture = (overlap = false): Board => ({
  name: '겹치기 테스트',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '담당자 A', color: '#5B8DEF' },
    { id: 'b', name: '담당자 B', color: '#AA79D9' },
  ],
  categories: [{ id: 'c', name: '업무' }],
  tasks: [
    {
      id: 'first',
      title: '먼저 할 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['a'],
      duration: 3,
      earliestStart: '2026-09-07',
      notes: '',
    },
    {
      id: 'second',
      title: '다음 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['a'],
      duration: 2,
      earliestStart: '2026-09-08',
      notes: '',
    },
    {
      id: 'other',
      title: '다른 사람 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['b'],
      duration: 2,
      earliestStart: '2026-09-07',
      notes: '',
    },
    {
      id: 'pending',
      title: '미배정 업무',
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
  ...(overlap ? { allowOverlap: true } : {}),
});
const row = (page: Page, id: string) => page.locator(`.task-row[data-task-id="${id}"]`).first();
const bar = (page: Page, id: string) => row(page, id).locator('.task-bar').first();
async function toggle(page: Page, checked: boolean) {
  const saved = page.waitForResponse(r => r.url().includes('/api/state') && r.request().method() === 'PUT');
  await page.getByRole('checkbox', { name: '겹치기 허용', exact: true }).setChecked(checked);
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByRole('checkbox', { name: '겹치기 허용', exact: true })).toBeEnabled();
}

test.beforeEach(async ({ page, request }) => {
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
  await write(request, fixture());
});

test(
  '기본 자동 일정 유지 → 겹침 드래그 → 체크 해제 자동 정렬 → 다시 켜면 요청 날짜 복원',
  { tag: '@scenario-C105' },
  async ({ page, request }) => {
    await page.route('**/api/state?workspace=schedule-test', async route => {
      if (route.request().method() === 'PUT') await new Promise(resolve => setTimeout(resolve, 150));
      await route.continue();
    });
    await page.goto('/workspace/schedule-test');
    await expect(page.getByRole('checkbox', { name: '겹치기 허용' })).not.toBeChecked();
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-10');
    await toggle(page, true);
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-10');
    const box = (await bar(page, 'second').boundingBox())!;
    await page.mouse.move(box.x + 12, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + 12 - 84, box.y + 12, { steps: 12 });
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-08');
    await expect(row(page, 'first')).toHaveAttribute('data-end', '2026-09-09');
    await expect(row(page, 'other')).toHaveAttribute('data-start', '2026-09-07');
    await expect(page.getByRole('checkbox', { name: '겹치기 허용' })).toBeDisabled();
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    const overlapping = (await state(request)).schedule;
    await toggle(page, false);
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-10');
    await toggle(page, true);
    expect((await state(request)).schedule).toEqual(overlapping);
    await page.reload();
    await expect(page.getByRole('checkbox', { name: '겹치기 허용' })).toBeChecked();
    await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-08');
  },
);

test(
  '겹침 모드의 기간 증감·배정 해제는 다른 업무를 옮기지 않음',
  { tag: '@scenario-C106' },
  async ({ page, request }) => {
    await write(request, fixture(true));
    await page.goto('/workspace/schedule-test');
    const original = (await state(request)).schedule;
    await bar(page, 'first').click();
    await expect(page.getByRole('dialog')).toContainText('선택한 담당자의 일정만 이동하거나 기간을 바꿉니다');
    await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect(row(page, 'first')).toHaveAttribute('data-end', '2026-09-10');
    expect((await state(request)).schedule.second).toEqual(original.second);
    await page.getByRole('button', { name: '기간 하루 줄이기' }).click();
    await expect(row(page, 'first')).toHaveAttribute('data-end', '2026-09-09');
    await page.getByRole('button', { name: '배정 해제', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.schedule.second).toEqual(original.second);
    expect(saved.schedule.other).toEqual(original.other);
    expect(saved.data.tasks).toHaveLength(4);
    expect(saved.schedule.first).toBeUndefined();
  },
);

test('겹쳐 배정할 시작일 선택·공동 담당자·휴일과 휴가 적용', { tag: '@scenario-C107' }, async ({ page, request }) => {
  await write(request, fixture(true));
  await page.goto('/workspace/schedule-test');
  await row(page, 'pending').locator('.task-assignment-button').click();
  await page.getByRole('checkbox', { name: '담당자 A', exact: true }).check();
  await page.getByRole('checkbox', { name: '담당자 B', exact: true }).check();
  await page.getByLabel('작업 기간').fill('3');
  await page.locator('.assignment-advanced summary').click();
  await expect(page.getByLabel('담당자 작업 순서')).toHaveCount(0);
  await page.getByLabel('시작일', { exact: true }).fill('2026-09-07');
  await page.getByRole('button', { name: '배정하기', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(row(page, 'pending')).toHaveAttribute('data-start', '2026-09-07');
  await expect(row(page, 'second')).toHaveAttribute('data-start', '2026-09-08');
  await page.getByRole('button', { name: '2026-09-08 업무일 설정', exact: true }).click();
  await page.getByRole('button', { name: /^휴일/ }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.locator('.vacation-day[data-date="2026-09-09"]').click();
  await page.getByRole('checkbox', { name: /담당자 B/ }).check();
  await page.getByRole('button', { name: '적용', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const saved = await state(request);
  expect(saved.schedule.pending.personDates!.a).toEqual(['2026-09-07', '2026-09-09', '2026-09-10']);
  expect(saved.schedule.pending.personDates!.b).toEqual(['2026-09-07', '2026-09-10', '2026-09-11']);
  expect(saved.schedule.first.dates).toEqual(['2026-09-07', '2026-09-09', '2026-09-10']);
  expect(saved.schedule.second.dates).toEqual(['2026-09-09', '2026-09-10']);
});

test(
  '설정은 워크스페이스별 저장되고 새 공간은 자동 조정이 기본',
  { tag: '@scenario-C108' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await toggle(page, true);
    const source = await state(request);
    const created = await createOwnedWorkspace(request, '별도 공간');
    expect(Boolean(created.data.allowOverlap)).toBeFalsy();
    await page.goto('/workspace/' + created.workspaceId);
    await expect(page.getByRole('checkbox', { name: '겹치기 허용' })).not.toBeChecked();
    await toggle(page, true);
    expect((await state(request)).revision).toBe(source.revision);
    await page.goto('/workspace/schedule-test');
    await expect(page.getByRole('checkbox', { name: '겹치기 허용' })).toBeChecked();
  },
);

test('체크 해제와 겹친 날짜를 변경 내역·JSON 백업으로 복원', { tag: '@scenario-C109' }, async ({ page, request }) => {
  await write(request, fixture(true));
  await page.goto('/workspace/schedule-test');
  const original = await state(request);
  await page.getByRole('button', { name: '내보내기' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /전체 데이터 백업/ }).click();
  const stream = await (await download).createReadStream();
  let json = '';
  for await (const chunk of stream!) json += chunk.toString();
  expect(JSON.parse(json).allowOverlap).toBe(true);
  await toggle(page, false);
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: '변경 내역' }).click();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('checkbox', { name: '겹치기 허용' })).toBeChecked();
  expect((await state(request)).schedule).toEqual(original.schedule);
  await toggle(page, false);
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: '프로젝트 설정' }).click();
  page.once('dialog', d => d.accept());
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'overlap.json', mimeType: 'application/json', buffer: Buffer.from(json) });
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('checkbox', { name: '겹치기 허용' })).toBeChecked();
  expect((await state(request)).schedule).toEqual(original.schedule);
});

test('설정 변경 중 동시 수정 충돌은 상대방의 데이터를 보존', { tag: '@scenario-C110' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  await page.route('**/api/state?workspace=schedule-test', async route => {
    if (route.request().method() === 'PUT') {
      const current = await state(request);
      current.data.tasks[0].notes = '다른 사람이 저장한 메모';
      await write(request, current.data);
    }
    await route.continue();
  });
  await page.getByRole('checkbox', { name: '겹치기 허용' }).click();
  await expect(page.getByRole('alert')).toContainText('다른 사람이 먼저 수정');
  const saved = await state(request);
  expect(saved.data.tasks[0].notes).toBe('다른 사람이 저장한 메모');
  expect(Boolean(saved.data.allowOverlap)).toBe(false);
  await expect(page.getByRole('checkbox', { name: '겹치기 허용' })).not.toBeChecked();
});

test('모바일에서도 체크박스와 일정 팝업이 화면 안에 표시', { tag: '@scenario-C111' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/workspace/schedule-test');
  await toggle(page, true);
  const box = (await page.getByRole('checkbox', { name: '겹치기 허용' }).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await row(page, 'first').locator('.task-assignment-button').click();
  await page.locator('.assignment-advanced summary').click();
  const popup = (await page.locator('.calendar-popover').boundingBox())!;
  expect(popup.x + popup.width).toBeLessThanOrEqual(390);
  expect(popup.y + popup.height).toBeLessThanOrEqual(844);
});

test('분할된 자동 일정을 켜도 유지하고 겹침 이동 후 서버 결과 일치', async ({ request }) => {
  let data = fixture();
  data = createMovePlan(data, 'first')('2026-09-08');
  const original = calculateSchedule(data);
  data = setOverlapMode(data, true);
  expect(calculateSchedule(data)).toEqual(original);
  data = createMovePlan(data, 'second')('2026-09-08');
  const overlapping = calculateSchedule(data);
  expect(overlapping.first).toEqual(original.first);
  await write(request, data);
  expect((await state(request)).schedule).toEqual(overlapping);
  data = prepareEdit(data, setOverlapMode(data, false));
  const linear = calculateSchedule(data);
  const dates = [...linear.first.dates, ...linear.second.dates];
  expect(new Set(dates).size).toBe(dates.length);
  await write(request, data);
  expect((await state(request)).schedule).toEqual(linear);
});
