import type { Route } from '@playwright/test';
import { test, expect, type Locator, type Page } from '../tests/scheduleFixtures';
import { hierarchyBoard, hierarchyTask } from '../tests/hierarchyFixture';
import { state, write, row } from '../tests/rangeTestHelpers';

async function open(page: Page, wbs = true, timeout = 5000) {
  await page.clock.setFixedTime(new Date('2026-10-08T12:00:00+09:00'));
  await page.goto('/workspace/schedule-test');
  await expect(row(page, 'A')).toBeVisible({ timeout });
  if (wbs) await page.getByRole('tab', { name: 'WBS', exact: true }).click();
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
async function edit(page: Page, label = 'B 산출물', value = '내 초안') {
  await button(page, label).click();
  await field(page, label).fill(value);
}

async function holdInlineSave(page: Page, cell: Locator) {
  let hold: ((route: Route) => void) | undefined;
  const pending = new Promise<Route>(resolve => {
    hold = resolve;
  });
  await page.route('**/api/state?*', route => {
    if (!hold || route.request().method() !== 'PUT') return route.continue();
    hold(route);
    hold = undefined;
  });
  await cell.press('Enter');
  return pending;
}

async function clickDuringSave(page: Page, cell: Locator, action: Locator) {
  const route = await holdInlineSave(page, cell);
  const response = await route.fetch();
  expect(response.status()).toBe(200);
  await action.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await route.fulfill({ response });
}

test('WBS 칸 저장 중 누른 업무 정보 편집은 저장된 산출물을 유지한다', async ({ page, request }) => {
  await write(request, hierarchyBoard());
  await open(page);
  await edit(page, 'B 산출물', '검수 보고서');
  await clickDuringSave(page, field(page, 'B 산출물'), button(page, 'B 업무 정보 편집'));
  const form = page.getByRole('dialog', { name: '업무 수정' });
  await expect(form.getByRole('textbox', { name: '산출물', exact: true })).toHaveValue('검수 보고서');
  await form.getByRole('textbox', { name: '완료 기준', exact: true }).fill('검토 승인');
  await form.getByRole('button', { name: '변경 사항 저장' }).click();
  await expect(form).toHaveCount(0);

  await page.reload();
  await page.getByRole('tab', { name: 'WBS', exact: true }).click();
  await expect(button(page, 'B 산출물')).toHaveText('검수 보고서');
  await expect(button(page, 'B 완료 기준')).toHaveText('검토 승인');
});

test('WBS 칸 저장 중 누른 배정 변경은 저장된 근무일을 표시한다', async ({ page, request }) => {
  await write(request, hierarchyBoard());
  await open(page);
  await button(page, 'B 근무일').click();
  const duration = page.getByRole('spinbutton', { name: 'B 근무일', exact: true });
  await duration.fill('5');
  await clickDuringSave(page, duration, button(page, 'B 배정 변경'));
  const popover = page.getByRole('dialog', { name: '업무 배정 변경' });
  await expect(popover.getByLabel('작업 기간 (근무일)', { exact: true })).toHaveValue('5');
});

test('WBS 칸 저장 중 삭제된 다른 업무의 편집 창은 열리지 않는다', async ({ page, request }) => {
  const { data } = await write(request, hierarchyBoard());
  await open(page);
  await edit(page);
  const route = await holdInlineSave(page, field(page, 'B 산출물'));
  await button(page, 'A 업무 정보 편집').click();
  await write(request, { ...data, tasks: data.tasks.filter(task => task.id !== 'A') });
  await route.continue();
  await expect(button(page, 'B 산출물')).toHaveText('내 초안');
  await expect(button(page, 'A 업무 정보 편집')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test(
  '같은 칸의 원격 저장은 충돌로, 다른 칸의 저장은 최신 값과 함께 반영한다',
  { tag: '@scenario-C363' },
  async ({ page, request }) => {
    const before = await write(request, hierarchyBoard());
    await open(page);
    await edit(page);
    const data = structuredClone(before.data);
    data.tasks.find(t => t.id === 'B')!.deliverable = '동료의 값';
    const polled = page.waitForResponse(
      async r =>
        r.request().method() === 'GET' &&
        r.url().includes('/api/state') &&
        r.status() === 200 &&
        (await r.json()).data.tasks.some((t: { deliverable?: string }) => t.deliverable === '동료의 값'),
    );
    await write(request, data);
    await polled;
    await field(page, 'B 산출물').press('Enter');
    await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
    expect((await state(request)).data.tasks.find(t => t.id === 'B')!.deliverable).toBe('동료의 값');
    // A fresh browser page with no stored recovery edits a separate task/field.
    await button(page, '초안 버리기').click();
    await edit(page, 'B 책임', '내 책임');
    const remote = (await state(request)).data;
    remote.tasks.find(t => t.id === 'B')!.deliverable = '동료의 새 값';
    const received = page.waitForResponse(
      async r =>
        r.request().method() === 'GET' &&
        r.url().includes('/api/state') &&
        r.status() === 200 &&
        (await r.json()).data.tasks.some((t: { deliverable?: string }) => t.deliverable === '동료의 새 값'),
    );
    await write(request, remote);
    await received;
    await field(page, 'B 책임').press('Enter');
    await expect(button(page, 'B 책임')).toHaveText('내 책임');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await state(request)).data.tasks.find(t => t.id === 'B')).toMatchObject({
      owner: '내 책임',
      deliverable: '동료의 새 값',
    });
  },
);

for (const failure of ['503', 'network'])
  test(
    `칸 저장 ${failure} 실패는 입력과 이유를 유지하고 재시도한다`,
    { tag: '@scenario-C370' },
    async ({ page, request }) => {
      await write(request, hierarchyBoard());
      await open(page);
      await edit(page);
      let fail = true;
      await page.route('**/api/state?*', async route => {
        if (route.request().method() !== 'PUT' || !fail) return route.continue();
        if (failure === 'network') return route.abort('failed');
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: '잠시 후 다시 시도해 주세요.' }),
        });
      });
      await field(page, 'B 산출물').press('Enter');
      await expect(field(page, 'B 산출물')).toHaveValue('내 초안');
      await expect(page.locator('.inline-cell-error')).toBeVisible();
      fail = false;
      await field(page, 'B 산출물').press('Enter');
      await expect(button(page, 'B 산출물')).toHaveText('내 초안');
    },
  );

test(
  '칸의 Tab·Shift+Tab과 탭 클릭은 저장 후 이동하고 담당 칸은 화살표로 이동한다',
  { tag: '@scenario-C371' },
  async ({ page, request }) => {
    await write(request, hierarchyBoard());
    await open(page);
    await edit(page, 'B 책임');
    await field(page, 'B 책임').press('Tab');
    await expect(button(page, 'B 산출물')).toBeFocused();
    await button(page, 'B 산출물').press('Enter');
    await field(page, 'B 산출물').fill('반대로');
    await field(page, 'B 산출물').press('Shift+Tab');
    await expect(button(page, 'B 책임')).toBeFocused();
    await button(page, 'B 배정 변경').focus();
    await button(page, 'B 배정 변경').press('ArrowDown');
    await expect(button(page, 'S 배정 하기')).toBeFocused();
    await edit(page, 'B 책임', '탭 이동');
    await page.getByRole('tab', { name: '일정', exact: true }).click();
    await expect(page.getByRole('tab', { name: '일정', exact: true })).toHaveAttribute('aria-selected', 'true');
    expect((await state(request)).data.tasks.find(t => t.id === 'B')!.owner).toBe('탭 이동');
    await button(page, 'B 근무일').click();
    const duration = page.getByRole('spinbutton', { name: 'B 근무일', exact: true });
    await duration.fill('5');
    await duration.press('Tab');
    await expect(button(page, 'B 시작일')).toBeFocused();
    await button(page, 'B 시작일').press('Enter');
    const date = page.locator('.timeline input[aria-label="B 시작일"]');
    await date.fill('2026-10-21');
    await date.press('Shift+Tab');
    await expect(button(page, 'B 근무일')).toBeFocused();
  },
);

test(
  '잘못된 칸은 blur·탭 이동에도 남고 새로고침은 경고하며 Esc만 취소한다',
  { tag: '@scenario-C372' },
  async ({ page, request }) => {
    const before = await write(request, hierarchyBoard());
    await open(page);
    await button(page, 'B 근무일').click();
    const input = page.getByRole('spinbutton', { name: 'B 근무일', exact: true });
    await input.fill('0');
    await page.locator('.wbs-panel h1').click();
    await expect(input).toHaveValue('0');
    await expect(page.locator('.inline-cell-error')).toBeVisible();
    await page.getByRole('tab', { name: '일정', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'WBS', exact: true })).toHaveAttribute('aria-selected', 'true');
    const warning = page.waitForEvent('dialog');
    const reload = page.reload({ timeout: 5000 }).catch(() => null);
    const dialog = await warning;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    await reload;
    await expect(input).toHaveValue('0');
    await input.fill('7');
    const validWarning = page.waitForEvent('dialog');
    const secondReload = page.reload({ timeout: 5000 }).catch(() => null);
    const validDialog = await validWarning;
    expect(validDialog.type()).toBe('beforeunload');
    await validDialog.dismiss();
    await secondReload;
    await expect(input).toHaveValue('7');
    await input.press('Escape');
    expect((await state(request)).data).toEqual(before.data);
  },
);

test(
  '간트 행 접기와 검색·그룹·담당 필터도 잘못된 칸을 버리지 않는다',
  { tag: '@scenario-C385' },
  async ({ page, request }) => {
    const before = await write(request, hierarchyBoard());
    await open(page, false);
    await button(page, 'B 근무일').click();
    const input = page.getByRole('spinbutton', { name: 'B 근무일', exact: true });
    await input.fill('0');
    await button(page, '모두 접기').click();
    await expect(input).toBeVisible();
    await page.locator('.group-toggle').filter({ hasText: '구현' }).click();
    await expect(input).toBeVisible();
    await page.getByLabel('업무 검색', { exact: true }).fill('없는 업무');
    await expect(input).toBeVisible();
    await expect(page.getByLabel('업무 검색', { exact: true })).toHaveValue('없는 업무');
    await expect(page.getByRole('status').filter({ hasText: '검색 결과 적용을 기다리고 있어요' })).toBeVisible();
    await page.getByLabel('담당자 필터', { exact: true }).selectOption('q');
    await expect(input).toBeVisible();
    await page.locator('.person-legend').getByRole('button', { name: '지수', exact: true }).click();
    await expect(input).toBeVisible();
    await expect(page.getByLabel('담당자 필터', { exact: true })).toHaveValue('all');
    await page.getByLabel('업무 그룹', { exact: true }).selectOption('people');
    await expect(input).toBeVisible();
    await expect(page.locator('.inline-cell-error')).toBeVisible();
    expect((await state(request)).data).toEqual(before.data);
    await input.fill('4');
    await button(page, '모두 접기').click();
    await expect(input).toHaveCount(0);
    await expect(row(page, 'B')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '검색 결과 적용을 기다리고 있어요' })).toHaveCount(0);
    await expect.poll(async () => (await state(request)).data.tasks.find(t => t.id === 'B')!.duration).toBe(4);
  },
);

test('마일스톤 이동 직후 Enter·Space는 업무 정보를 연다', { tag: '@scenario-C375' }, async ({ page, request }) => {
  const board = hierarchyBoard();
  board.tasks.push(hierarchyTask('M', { milestone: true, duration: 0, earliestStart: '2026-10-21' }));
  await write(request, board);
  await open(page, false);
  const marker = row(page, 'M').locator('.milestone-marker');
  await marker.scrollIntoViewIfNeeded();
  const b = (await marker.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 42, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(marker).toHaveAttribute('data-date', '2026-10-22');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  for (const key of ['Enter', 'Space']) {
    await marker.focus();
    await marker.press(key);
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test(
  '999개 업무에서 배정된 상위 아래 마일스톤 추가는 한도 경고를 미리 보여 준다',
  { tag: '@scenario-C376' },
  async ({ page, request }) => {
    const board = hierarchyBoard();
    while (board.tasks.length < 999) board.tasks.push(hierarchyTask('X' + board.tasks.length));
    await write(request, board);
    // As in the 1,000-row hierarchy check, wait for the rendered board before testing the warning.
    await open(page, false, 15000);
    await row(page, 'A').getByRole('button', { name: 'A에 하위 업무 추가', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('업무명').fill('M');
    await form.getByLabel('마일스톤 (날짜 하나 · 기간 0일)').check();
    await form.getByLabel('마일스톤 날짜').fill('2026-10-21');
    await expect(form.getByRole('note')).toHaveText(
      '여기에는 넣을 수 없어요 · 새 하위 업무를 만들 자리가 없어요. (최대 1000개)',
    );
    await expect(form.getByRole('button', { name: '업무 추가', exact: true })).toBeDisabled();
  },
);

test(
  '열린 칸의 업무가 원격 삭제되면 입력을 복구 초안으로 넘긴다',
  { tag: '@scenario-C377' },
  async ({ page, request }) => {
    await write(request, hierarchyBoard());
    await open(page);
    await edit(page);
    const remote = (await state(request)).data;
    remote.tasks = remote.tasks.filter(t => t.id !== 'B');
    await write(request, remote);
    await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible({ timeout: 10000 });
    await expect(page.getByLabel('보관된 초안 내용')).toContainText('내 초안');
    expect((await state(request)).data.tasks.some(t => t.id === 'B')).toBe(false);
  },
);

for (const date of ['2026-01-05', '2027-08-02'])
  test(
    `화면 범위 밖 ${date} 마일스톤은 날짜로 이동해 표시하고 끌 수 있다`,
    { tag: '@scenario-C378' },
    async ({ page, request }) => {
      const board = hierarchyBoard();
      board.tasks.push(hierarchyTask('M', { milestone: true, duration: 0, earliestStart: date }));
      const before = await write(request, board);
      await open(page, false);
      await row(page, 'M')
        .getByRole('button', { name: `${date} 마일스톤으로 이동`, exact: true })
        .click();
      const marker = row(page, 'M').locator('.milestone-marker');
      await expect(marker).toHaveAttribute('data-date', date);
      await marker.scrollIntoViewIfNeeded();
      const b = (await marker.boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2 + 42, b.y + b.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect(marker).not.toHaveAttribute('data-date', date);
      expect((await state(request)).schedule).toEqual(before.schedule);
    },
  );

test(
  '체험의 칸 입력은 튜토리얼 코스·단계 이동 전에 저장되고 잘못된 값은 이동·초기화를 막는다',
  { tag: '@scenario-C379' },
  async ({ page }) => {
    await page.goto('/demo');
    await page.getByLabel('체험 코스').selectOption('wbs');
    await edit(page, '사용자 흐름 설계 산출물', '이동 전에 저장');
    await page.getByLabel('체험 코스').selectOption('workload');
    await expect(page.getByLabel('체험 코스')).toHaveValue('workload');
    await button(page, '튜토리얼 건너뛰기').click();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await expect(button(page, '사용자 흐름 설계 산출물')).toHaveText('이동 전에 저장');
    await button(page, '이 기능 안내').click();
    await edit(page, '사용자 흐름 설계 완료 기준', '단계 이동 저장');
    await button(page, '체험 마치기').click();
    await expect(button(page, '사용자 흐름 설계 완료 기준')).toHaveText('단계 이동 저장');
    await button(page, '사용자 흐름 설계 근무일').click();
    const input = page.getByRole('spinbutton', { name: '사용자 흐름 설계 근무일', exact: true });
    await input.fill('0');
    await button(page, '처음부터 체험하기').click();
    await expect(input).toHaveValue('0');
    await expect(page.locator('.inline-cell-error')).toBeVisible();
    await input.press('Escape');
    page.once('dialog', d => d.accept());
    await button(page, '처음부터 체험하기').click();
    await expect(page.locator('.task-row')).toHaveCount(11);
  },
);

for (const status of [401, 403, 404])
  test(
    `칸 저장 ${status} 응답은 입력을 정리하고 보관하지 않는다`,
    { tag: '@scenario-C380' },
    async ({ page, request }) => {
      await write(request, hierarchyBoard());
      await open(page);
      await edit(page);
      await page.route('**/api/state?*', async route =>
        route.request().method() === 'PUT'
          ? route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: '권한 없음' }) })
          : route.continue(),
      );
      await field(page, 'B 산출물').press('Enter');
      await expect(field(page, 'B 산출물')).toHaveCount(0);
      await expect(page.getByRole('dialog', { name: '보관된 초안' })).toHaveCount(0);
      expect((await state(request)).data.tasks.find(t => t.id === 'B')!.deliverable).toBeUndefined();
    },
  );

test(
  '근무일 충돌은 배정 의도로 복구하고 계산된 시작일만 바뀌면 바로 저장한다',
  { tag: '@scenario-C381' },
  async ({ page, request }) => {
    await write(request, hierarchyBoard());
    await open(page);
    await button(page, 'B 근무일').click();
    const input = page.getByRole('spinbutton', { name: 'B 근무일', exact: true });
    await input.fill('6');
    const remote = (await state(request)).data;
    remote.tasks.find(t => t.id === 'B')!.duration = 4;
    await write(request, remote);
    await input.press('Enter');
    const recovery = page.getByRole('dialog', { name: '보관된 초안' });
    await expect(recovery).toBeVisible();
    expect((await state(request)).data.tasks.find(t => t.id === 'B')!.duration).toBe(4);
    await recovery.getByRole('button', { name: '최신 일정에서 다시 검토', exact: true }).click();
    await recovery.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(recovery).toHaveCount(0);
    expect((await state(request)).schedule.B.dates).toHaveLength(6);
    await write(request, hierarchyBoard());
    await page.reload();
    await page.getByRole('tab', { name: 'WBS', exact: true }).click();
    await button(page, 'B 근무일').click();
    await input.fill('5');
    const next = (await state(request)).data;
    next.tasks.find(t => t.id === 'A')!.duration = 2;
    await write(request, next);
    await input.press('Enter');
    await expect(button(page, 'B 근무일')).toHaveText('5');
    await expect(recovery).toHaveCount(0);
    expect((await state(request)).data.tasks.find(t => t.id === 'A')!.duration).toBe(2);
  },
);

for (const kind of ['status', 'milestone'])
  test(`${kind} 칸도 저장 실패 후 입력을 유지하고 재시도한다`, { tag: '@scenario-C382' }, async ({ page, request }) => {
    const board = hierarchyBoard();
    board.tasks.push(hierarchyTask('M', { milestone: true, duration: 0, earliestStart: '2026-10-21' }));
    await write(request, board);
    await open(page);
    let fail = true;
    await page.route('**/api/state?*', async route =>
      route.request().method() === 'PUT' && fail
        ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: '재시도' }) })
        : route.continue(),
    );
    const save = async () => {
      if (kind === 'status') {
        await page
          .getByRole('group', { name: 'B 상태 선택' })
          .getByRole('button', { name: '진행', exact: true })
          .click();
      } else await page.locator('.wbs-table').getByLabel('M 마일스톤 날짜', { exact: true }).press('Enter');
    };
    if (kind === 'status') await button(page, 'B 상태 대기').click();
    else {
      await button(page, 'M 마일스톤 날짜').click();
      await page.locator('.wbs-table').getByLabel('M 마일스톤 날짜', { exact: true }).fill('2026-10-22');
    }
    await save();
    await expect(page.locator('.inline-cell-error')).toBeVisible();
    fail = false;
    await save();
    if (kind === 'status') await expect(button(page, 'B 상태 진행')).toBeVisible();
    else await expect(button(page, 'M 마일스톤 날짜')).toContainText('2026-10-22');
  });

test(
  '작업 공간을 떠나는 링크는 칸 저장을 기다리고 실패하면 현재 화면에 남는다',
  { tag: '@scenario-C383' },
  async ({ page, request }) => {
    await write(request, hierarchyBoard());
    await open(page);
    await edit(page);
    let fail = true;
    await page.route('**/api/state?*', async route =>
      route.request().method() === 'PUT' && fail
        ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: '재시도' }) })
        : route.continue(),
    );
    const link = page.locator('.board-context a').first();
    await link.click();
    await expect(page.locator('.inline-cell-error')).toBeVisible();
    await expect(page).toHaveURL(/workspace\/schedule-test/);
    fail = false;
    await link.click();
    await expect(page).toHaveURL(/\/app$/);
    expect((await state(request)).data.tasks.find(t => t.id === 'B')!.deliverable).toBe('내 초안');
  },
);

test(
  '같은 숫자 표기와 상태 화살표 이동은 저장이나 기본 status 생성을 하지 않는다',
  { tag: '@scenario-C384' },
  async ({ page, request }) => {
    const before = await write(request, hierarchyBoard());
    await open(page);
    await button(page, 'B 근무일').click();
    await page.getByRole('spinbutton', { name: 'B 근무일', exact: true }).fill('03');
    await page.keyboard.press('Enter');
    await expect(button(page, 'B 근무일')).toHaveText('3');
    await button(page, 'B 상태 대기').focus();
    await page.keyboard.press('ArrowDown');
    await button(page, 'B 상태 대기').click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    expect((await state(request)).revision).toBe(before.revision);
    expect((await state(request)).data).toEqual(before.data);
  },
);
