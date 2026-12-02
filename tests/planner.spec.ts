import { expect, test } from './scheduleFixtures';
import type { Board, Task } from '../src/types';
import { state, write } from './rangeTestHelpers';

const task = (id: string, name: string, person = 'a', duration = 2): Task => ({
  id,
  title: name,
  code: 'F-100',
  type: 'BE',
  categoryId: 'cat',
  assigneeIds: [person],
  duration,
  earliestStart: '2026-09-07',
  status: 'todo',
  notes: '',
});
const initial = (): Board => ({
  name: '테스트 프로젝트',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '최지우', color: '#5B8DEF' },
    { id: 'b', name: '이도윤', color: '#AA79D9' },
  ],
  categories: [{ id: 'cat', name: '서비스 공통' }],
  tasks: [task('first', '첫 번째 업무'), task('second', '두 번째 업무'), task('other', '다른 담당자 업무', 'b')],
  leaves: [],
  holidays: [],
  isExample: false,
});

test.beforeEach(async ({ request }) => {
  await write(request, initial());
});

test('업무 중간 삽입, 기간 수정, 삭제 시 후속 일정 자동 조정', { tag: '@scenario-C131' }, async ({ page, request }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/workspace/schedule-test');
  await expect(page.getByLabel('워크스페이스: 테스트 프로젝트', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '업무 추가', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('업무명').fill('긴급 업무');
  await dialog.getByRole('button', { name: '업무 추가', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.locator('.task-info').filter({ hasText: '긴급 업무' }).locator('.task-assignment-button').click();
  await page.getByRole('checkbox', { name: '최지우' }).check();
  await page.getByLabel('작업 기간').fill('3');
  await page.locator('.assignment-advanced summary').click();
  await page.getByLabel('담당자 작업 순서').selectOption('second');
  await page.getByRole('button', { name: '배정하기', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  let saved = await state(request);
  expect(saved.schedule.second.start).toBe('2026-09-14');
  expect(saved.schedule.other.start).toBe('2026-09-07');
  await page.locator('.task-info').filter({ hasText: '긴급 업무' }).locator('.task-assignment-button').click();
  await page.getByLabel('작업 기간').fill('4');
  await page.getByRole('button', { name: '배정 변경', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  saved = await state(request);
  expect(saved.schedule.second.start).toBe('2026-09-15');
  await page.locator('.task-info').filter({ hasText: '긴급 업무' }).locator('.task-details-button').click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  saved = await state(request);
  expect(saved.schedule.second.start).toBe('2026-09-09');
  expect(saved.data.tasks).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('휴가 등록과 삭제가 해당 담당자에게만 반영', { tag: '@scenario-C132' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
  await page.getByRole('button', { name: '날짜로 입력' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('시작일').fill('2026-09-08');
  await dialog.getByLabel('종료일').fill('2026-09-09');
  await dialog.getByRole('button', { name: '휴가 저장' }).click();
  await expect(dialog).not.toBeVisible();
  let saved = await state(request);
  expect(saved.schedule.first.dates).toEqual(['2026-09-07', '2026-09-10']);
  expect(saved.schedule.second.start).toBe('2026-09-11');
  expect(saved.schedule.other.start).toBe('2026-09-07');
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: /휴가 관리/ }).click();
  await page.locator('.leave-card').click();
  await page.getByRole('button', { name: '날짜로 입력' }).click();
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  saved = await state(request);
  expect(saved.schedule.second.start).toBe('2026-09-09');
});

test('검색, 담당자 필터, 그룹 접기 및 CSV 내보내기', { tag: '@scenario-C133' }, async ({ page }) => {
  await page.goto('/workspace/schedule-test');
  await expect(page.locator('.task-info')).toHaveCount(3);
  await page.getByLabel('업무 검색').fill('두 번째');
  await expect(page.locator('.task-info')).toHaveCount(1);
  await page.getByLabel('검색 지우기').click();
  await page.getByLabel('담당자 필터').selectOption('b');
  await expect(page.locator('.task-info')).toHaveCount(1);
  await page.getByLabel('담당자 필터').selectOption('all');
  await page.locator('.group-toggle').click();
  await expect(page.locator('.task-info')).toHaveCount(0);
  await page.locator('.group-toggle').click();
  await expect(page.locator('.task-info')).toHaveCount(3);
  await page.getByRole('button', { name: '내보내기' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /일정 CSV 다운로드/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain('.csv');
  const stream = await download.createReadStream();
  let csv = '';
  for await (const chunk of stream!) csv += chunk.toString();
  expect(csv).toContain('두 번째 업무');
  expect(csv).toContain('2026-09-09');
});

test(
  '두 브라우저 공유 및 오래된 편집의 덮어쓰기 차단',
  { tag: '@scenario-C134' },
  async ({ page, browser, request }) => {
    await page.goto('/workspace/schedule-test');
    const secondContext = await browser.newContext({ storageState: await request.storageState() });
    const second = await secondContext.newPage();
    await second.goto(test.info().project.use.baseURL! + '/workspace/schedule-test');
    await second.locator('.task-info').filter({ hasText: '첫 번째 업무' }).locator('.task-details-button').click();
    await second.getByLabel('업무명').fill('충돌한 변경');
    await page.locator('.task-info').filter({ hasText: '첫 번째 업무' }).locator('.task-details-button').click();
    await page.getByLabel('업무명').fill('먼저 저장한 변경');
    await page.getByRole('button', { name: '변경 사항 저장' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await second.getByRole('button', { name: '변경 사항 저장' }).click();
    await expect(second.getByRole('alert')).toContainText('다른 사람이 먼저 수정');
    await expect(second.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
    await second.getByRole('button', { name: '최신 일정 보기' }).click();
    expect((await state(request)).data.tasks[0].title).toBe('먼저 저장한 변경');
    await page.locator('.task-info').filter({ hasText: '먼저 저장한 변경' }).locator('.task-details-button').click();
    await page.getByLabel('업무명').fill('실시간 동기화 확인');
    await page.getByRole('button', { name: '변경 사항 저장' }).click();
    await expect(second.locator('.task-info').filter({ hasText: '실시간 동기화 확인' })).toBeVisible({ timeout: 7000 });
    await secondContext.close();
  },
);

test('팀원 색상, 공통 휴무일, 변경 되돌리기', { tag: '@scenario-C135' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: /팀원 관리/ }).click();
  await page.getByRole('button', { name: '최지우 색상 #43A58F' }).click();
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect((await state(request)).data.people[0].color).toBe('#43A58F');
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: '프로젝트 설정' }).click();
  await page.getByRole('button', { name: '휴무일 추가' }).click();
  await page.getByLabel('휴무일 1 날짜').fill('2026-09-07');
  await page.getByLabel('휴무일 1 이름').fill('회사 휴무');
  await page.getByRole('button', { name: '설정 저장' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  let saved = await state(request);
  expect(saved.schedule.first.start).toBe('2026-09-08');
  expect(saved.schedule.other.start).toBe('2026-09-08');
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: '변경 내역' }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  saved = await state(request);
  expect(saved.schedule.first.start).toBe('2026-09-07');
  expect(saved.data.people[0].color).toBe('#43A58F');
});

test('모바일 가로 넘침 없이 업무 편집과 휴가 화면 사용', { tag: '@scenario-C136' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/workspace/schedule-test');
  await expect(page.getByLabel('워크스페이스: 테스트 프로젝트', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.locator('.task-info').first().locator('.task-details-button').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('업무명').fill('모바일 수정');
  await page.getByRole('button', { name: '변경 사항 저장' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: /^휴가 관리/ }).click();
  await expect(page.getByRole('heading', { name: '휴가 관리' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test(
  '개인 공간에서도 일정표가 화면 너비를 사용하고 전역 공간 생성 메뉴가 없음',
  { tag: '@scenario-C137' },
  async ({ page }) => {
    await page.goto('/workspace/schedule-test');
    await expect(page.locator('.task-info')).toHaveCount(3);
    const geometry = await page.locator('.timeline').evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: r.x, width: r.width, viewportWidth: innerWidth };
    });
    expect(geometry.x).toBe(0);
    expect(geometry.width).toBe(geometry.viewportWidth);
    await expect(page.getByRole('button', { name: '새 워크스페이스', exact: true })).toHaveCount(0);
  },
);
