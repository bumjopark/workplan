import { selectAdjustmentPeople } from './productHelpers';
import { test, expect } from './scheduleFixtures';
import { fixture, state, write } from './rangeTestHelpers';
import { createOwnedWorkspace, dragHeader, position } from './productHelpers';

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.goto('/workspace/schedule-test');
  await page.locator('.timeline').waitFor();
});

test(
  '접힌 검색 결과를 자동으로 보여주고 과거 일정으로 이동, 검색 종료 시 접힘 복원',
  { tag: '@scenario-C138' },
  async ({ page, request }, info) => {
    const before = await state(request);
    await page.getByRole('button', { name: '모두 접기' }).click();
    await page.getByLabel('다음 달').click();
    await page.getByLabel('다음 달').click();
    await page.getByLabel('다음 달').click();
    await page.getByLabel('업무 검색').fill('김하늘 기존');
    await expect(page.locator('.task-row')).toHaveCount(1);
    await expect(page.locator('.task-bar')).toHaveCount(0);
    await page.getByRole('button', { name: '김하늘 기존 업무 일정으로 이동', exact: true }).click();
    await expect(page.locator('.task-bar').first()).toBeInViewport();
    await expect(page.locator('.located-task')).toHaveCount(1);
    await page.screenshot({ path: info.outputPath('search-jump.png') });
    await page.getByLabel('검색 지우기').click();
    await expect(page.locator('.task-row')).toHaveCount(0);
    expect((await state(request)).revision).toBe(before.revision);
  },
);

test(
  '담당자별·축소·필터·스크롤 위치를 새로고침 및 워크스페이스별로 기억',
  { tag: '@scenario-C139' },
  async ({ page, request }) => {
    const created = await createOwnedWorkspace(request, '다른 보기');
    await page.getByLabel('업무 그룹').selectOption('people');
    await page.getByLabel('시간 눈금').selectOption('26');
    await page.getByLabel('담당자 필터').selectOption('a');
    await page.locator('.timeline').evaluate(e => (e.scrollLeft = 720));
    await expect.poll(() => position(page)).toEqual({ left: 720, top: 0 });
    await page.reload();
    await expect(page.getByLabel('시간 눈금')).toHaveValue('26');
    await expect(page.getByLabel('업무 그룹')).toHaveValue('people');
    await expect(page.getByLabel('담당자 필터')).toHaveValue('a');
    await expect.poll(() => position(page)).toEqual({ left: 720, top: 0 });
    await page.goto(`/workspace/${created.workspaceId}`);
    await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
    await page.getByLabel('시간 눈금').selectOption('60');
    await page.goto('/workspace/schedule-test');
    await expect(page.getByLabel('시간 눈금')).toHaveValue('26');
    await expect(page.getByLabel('담당자 필터')).toHaveValue('a');
    await expect.poll(() => position(page)).toEqual({ left: 720, top: 0 });
    expect(created.workspaceId).toBeTruthy();
  },
);

test('저장된 보기의 잘못된 값과 삭제된 담당자는 기본값으로 복구', { tag: '@scenario-C140' }, async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'moa:view:1:schedule-test',
      JSON.stringify({
        zoom: -500,
        view: 'bad',
        personFilter: 'deleted',
        rangeStart: 'not-a-date',
        collapsed: [null],
        position: { left: 'bad', top: -1 },
      }),
    ),
  );
  await page.reload();
  await expect(page.getByLabel('담당자 필터')).toHaveValue('all');
  await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
  await expect(page.locator('.task-row')).toHaveCount(4);
});

test(
  '다른 사람으로 필터한 화면에서도 전체 변경 목록 확인·이동·취소 후 원래 보기 복구',
  { tag: '@scenario-C141' },
  async ({ page, request }, info) => {
    const b = fixture();
    b.tasks.push(
      ...Array.from({ length: 20 }, (_, i) => ({
        ...b.tasks[1],
        id: `after-${i}`,
        title: `후속 업무 ${i}`,
        duration: 2,
      })),
    );
    const before = await write(request, b);
    await page.reload();
    await page.getByLabel('담당자 필터').selectOption('b');
    await page.getByLabel('업무 검색').fill('이도윤');
    const original = await position(page);
    await page.getByRole('button', { name: '담당자 일정 조정' }).click();
    await selectAdjustmentPeople(page, ['a']);
    await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
    await dragHeader(page, '2026-09-07', '2026-09-10');
    await page.getByRole('button', { name: '변경되는 업무 21개 보기' }).click();
    const panel = page.getByRole('region', { name: '변경되는 업무 목록' });
    await expect(panel.locator('.schedule-change-list>section')).toHaveCount(21);
    await panel.getByRole('button', { name: /^후속 업무 19 / }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator('.located-task .task-bar').first()).toBeInViewport();
    await expect(page.getByLabel('담당자 필터')).toHaveValue('all');
    await expect(page.getByLabel('업무 검색')).toHaveValue('');
    expect((await state(request)).revision).toBe(before.revision);
    await page.screenshot({ path: info.outputPath('impact-jump-preview.png') });
    await page.getByRole('button', { name: '취소', exact: true }).click();
    await expect(page.getByLabel('담당자 필터')).toHaveValue('b');
    await expect(page.getByLabel('업무 검색')).toHaveValue('이도윤');
    await expect.poll(() => position(page)).toEqual(original);
    expect((await state(request)).data).toEqual(before.data);
  },
);

test('변경 목록의 Escape는 목록만 닫고 미리보기는 유지', { tag: '@scenario-C142' }, async ({ page, request }) => {
  const before = await state(request);
  await page.getByRole('button', { name: '담당자 일정 조정' }).click();
  await dragHeader(page, '2026-09-09', '2026-09-11');
  await page.getByRole('button', { name: /변경되는 업무.*보기/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.schedule-changes-panel')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '비워 두기 확정' })).toBeEnabled();
  await page.keyboard.press('Escape');
  expect((await state(request)).revision).toBe(before.revision);
});

test(
  '모바일 변경 목록과 확정 버튼이 화면 안에 있고 저장 없이 닫기 가능',
  { tag: '@scenario-C143' },
  async ({ page, request }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const before = await state(request);
    await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
    await page.locator('.days button[data-date="2026-09-09"]').press('Enter');
    await page.getByRole('button', { name: /변경되는 업무.*보기/ }).click();
    const panel = page.locator('.schedule-changes-panel'),
      box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.height).toBeGreaterThan(100);
    await expect(page.getByRole('button', { name: '휴가 확정' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.screenshot({ path: info.outputPath('mobile-impact.png') });
    await page.getByLabel('변경 목록 닫기').click();
    await page.getByRole('button', { name: '취소', exact: true }).click();
    expect((await state(request)).revision).toBe(before.revision);
  },
);

test(
  '조정 결과로 이동해 저장한 위치도 새로고침 뒤 유지, 삭제된 접힘 설정 정리',
  { tag: '@scenario-C144' },
  async ({ page, request }) => {
    const b = fixture();
    b.tasks.push(
      ...Array.from({ length: 18 }, (_, i) => ({
        ...b.tasks[1],
        id: `later-${i}`,
        title: `나중 업무 ${i}`,
        duration: 2,
      })),
    );
    await write(request, b);
    await page.reload();
    await page.getByRole('button', { name: '담당자 일정 조정' }).click();
    await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
    await dragHeader(page, '2026-09-07', '2026-09-10');
    await page.getByRole('button', { name: /변경되는 업무.*보기/ }).click();
    await page.locator('.schedule-change-list button').last().click();
    await page.getByRole('button', { name: '전체 미루기 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const savedPosition = await position(page);
    await page.reload();
    await expect.poll(() => position(page)).toEqual(savedPosition);
    await page.addInitScript(() => {
      const key = 'moa:view:1:schedule-test',
        value = JSON.parse(localStorage.getItem(key)!);
      localStorage.setItem(key, JSON.stringify({ ...value, collapsed: ['removed-category', 'cat'] }));
    });
    await page.reload();
    await expect(page.locator('.task-row')).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('moa:view:1:schedule-test')!).collapsed))
      .toEqual(['cat']);
  },
);

test('깨진 초안 저장소는 흰 화면 없이 무시', { tag: '@scenario-C145' }, async ({ page }) => {
  await page.evaluate(() =>
    sessionStorage.setItem(
      'moa:recovery:1:schedule-test',
      JSON.stringify({
        id: 'bad',
        workspace: 'schedule-test',
        description: 'bad',
        base: { tasks: [], people: [] },
        data: { tasks: [{ title: null }], people: [] },
      }),
    ),
  );
  await page.reload();
  await expect(page.locator('.task-row')).toHaveCount(4);
  await expect(page.locator('.recovery-banner')).toHaveCount(0);
});
