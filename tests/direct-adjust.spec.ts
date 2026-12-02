import { createOwnedWorkspace } from './productHelpers';
import { selectAdjustmentPeople } from './productHelpers';
import { expect, test, type Page } from './scheduleFixtures';
import { calculateSchedule, prepareEdit } from '../src/scheduling';
import { withReservedTimes, shiftPeopleSchedule } from '../src/personSchedule';
import { assertSchedule, assertOthersUnchanged } from './scheduleInvariants';
import { fixture, state, write } from './rangeTestHelpers';
import type { Board } from '../src/types';

async function open(page: Page, mode: 'reserve' | 'shift' = 'reserve', person = 'a') {
  await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
  await selectAdjustmentPeople(page, [person]);
  if (mode === 'shift') await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);
}
async function point(page: Page, date: string) {
  const button = page.locator(`.days button[data-date="${date}"]`);
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function dragDates(page: Page, start: string, end: string, release = true) {
  const a = await point(page, start);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  const b = await point(page, end);
  await page.mouse.move(b.x, b.y, { steps: 10 });
  if (release) await page.mouse.up();
}
async function visible(page: Page, board: Board, zoom = 42) {
  const expected = calculateSchedule(board);
  const days = await page.locator('.days button').evaluateAll(es => es.map(e => e.getAttribute('data-date')!));
  const rows = await page.locator('.task-row').evaluateAll(es =>
    es.map(e => ({
      id: e.getAttribute('data-task-id')!,
      bars: [...e.querySelectorAll<HTMLElement>('.task-bar')].map(b => ({
        person: b.dataset.people!,
        date: b.dataset.date!,
        width: parseFloat(b.style.width),
      })),
    })),
  );
  for (const row of rows)
    for (const person of board.tasks.find(t => t.id === row.id)!.assigneeIds) {
      const actual = row.bars
        .filter(b => b.person === person)
        .flatMap(b => days.slice(days.indexOf(b.date), days.indexOf(b.date) + Math.round((b.width + 6) / zoom)));
      expect(actual).toEqual(
        (expected[row.id]?.personDates?.[person] ?? expected[row.id]?.dates ?? []).filter(d => days.includes(d)),
      );
    }
}

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto('/workspace/schedule-test');
});

test(
  '전체 미루기 초록 경계: 0일은 겹치고 1·2일은 정확히 1·2칸',
  { tag: '@scenario-C029' },
  async ({ page, request }, info) => {
    const before = await state(request);
    await open(page, 'shift');
    const start = await point(page, '2026-09-09');
    await page.mouse.click(start.x, start.y);
    const selection = page.locator('.person-selection-column');
    for (const [date, cells] of [
      ['2026-09-09', 0],
      ['2026-09-10', 1],
      ['2026-09-11', 2],
    ] as const) {
      const target = await point(page, date);
      await page.mouse.move(target.x, target.y, { steps: 8 });
      await expect(selection).toHaveAttribute('data-end', date);
      const geometry = await selection.evaluate(el => ({
        width: el.getBoundingClientRect().width,
        first: parseFloat(getComputedStyle(el, '::before').left),
        last: parseFloat(getComputedStyle(el, '::after').left),
      }));
      expect(geometry.width).toBe(cells * 42);
      expect(geometry.last - geometry.first).toBe(cells * 42);
      await expect(page.locator('.day.is-person-selected')).toHaveCount(cells);
      if (cells) await visible(page, shiftPeopleSchedule(before.data, [{ personId: 'a', days: cells }], '2026-09-09'));
      else await visible(page, before.data);
      await page.screenshot({ path: info.outputPath(`shift-${cells}-days.png`) });
    }
    await page.keyboard.press('Escape');
    expect((await state(request)).revision).toBe(before.revision);
    await open(page, 'reserve');
    await dragDates(page, '2026-09-09', '2026-09-09');
    expect((await selection.boundingBox())!.width).toBe(42);
    await expect(page.locator('.day.is-person-selected')).toHaveCount(1);
  },
);

for (const reverse of [false, true])
  test(
    `비워 두기: 날짜 드래그 중 미리보기, 확정 전 저장 없음 ${reverse}`,
    { tag: '@scenario-C030' },
    async ({ page, request }, info) => {
      const before = await state(request);
      await open(page);
      await dragDates(page, reverse ? '2026-09-11' : '2026-09-09', reverse ? '2026-09-09' : '2026-09-11', false);
      const expected = withReservedTimes(before.data, [
        { id: 'preview', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '여유 시간' },
      ]);
      await expect(page.locator('.reserved-cell')).toHaveCount(1);
      await visible(page, expected);
      expect((await state(request)).revision).toBe(before.revision);
      await expect(page.getByRole('button', { name: '비워 두기 확정' })).toHaveCount(0);
      await page.mouse.up();
      await expect(page.getByRole('button', { name: '비워 두기 확정' })).toBeEnabled();
      await page.screenshot({ animations: 'disabled', path: info.outputPath('reserve-main-preview.png') });
      await page.getByRole('button', { name: '비워 두기 확정' }).click();
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
      const saved = await state(request);
      assertSchedule(saved.data, saved.schedule);
      assertOthersUnchanged(before.data, saved.data, ['a']);
      expect(saved.data.reservedTimes![0].start).toBe('2026-09-09');
      await visible(page, saved.data);
    },
  );

for (const overlap of [false, true])
  test(
    `전체 미루기: 두 번 클릭하고 이동 중 전체 막대 확인 ${overlap}`,
    { tag: '@scenario-C031' },
    async ({ page, request }, info) => {
      const b = fixture();
      b.allowOverlap = overlap;
      const before = await write(request, b);
      await page.reload();
      await open(page, 'shift');
      const start = await point(page, '2026-09-09');
      await page.mouse.click(start.x, start.y);
      await expect(page.locator('.person-adjust-guide')).toContainText('목표 날짜를 클릭');
      const target = await point(page, '2026-09-14');
      await page.mouse.move(target.x, target.y, { steps: 12 });
      const expected = shiftPeopleSchedule(before.data, [{ personId: 'a', days: 3 }], '2026-09-09');
      await expect(page.locator('.person-adjust-guide')).toContainText('3업무일 뒤로');
      await visible(page, expected);
      expect((await state(request)).revision).toBe(before.revision);
      await expect(page.getByRole('button', { name: '전체 미루기 확정' })).toHaveCount(0);
      expect(await page.locator('.task-original-outline').count()).toBeGreaterThan(0);
      await page.mouse.click(target.x, target.y);
      await expect(page.getByRole('button', { name: '전체 미루기 확정' })).toBeEnabled();
      await page.screenshot({ animations: 'disabled', path: info.outputPath('shift-main-preview.png') });
      await page.getByRole('button', { name: '전체 미루기 확정' }).click();
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
      const saved = await state(request);
      assertSchedule(saved.data, saved.schedule);
      assertOthersUnchanged(before.data, saved.data, ['a']);
      expect(saved.schedule['a-work'].personDates!.a.slice(0, 2)).toEqual(['2026-09-07', '2026-09-08']);
      await visible(page, expected);
    },
  );

for (const mode of ['reserve', 'shift'] as const)
  test(
    `메인 ${mode} 미리보기 취소와 다시 선택은 저장하지 않음`,
    { tag: '@scenario-C032' },
    async ({ page, request }) => {
      const before = await state(request);
      await open(page, mode);
      await dragDates(page, '2026-09-09', '2026-09-14');
      await expect(page.locator('.person-selection-column')).toHaveCount(1);
      await page.getByRole('button', { name: '다시 선택', exact: true }).click();
      await visible(page, before.data);
      await expect(page.locator('.person-selection-column')).toHaveCount(0);
      await dragDates(page, '2026-09-09', '2026-09-14');
      await page.keyboard.press('Escape');
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
      await visible(page, before.data);
      expect((await state(request)).revision).toBe(before.revision);
    },
  );

test(
  '기존 비워 두기를 메인에서 수정·해제하고 확정 전 결과를 확인',
  { tag: '@scenario-C033' },
  async ({ page, request }) => {
    const b = withReservedTimes(fixture(), [
      { id: 'r', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '고객사 대기' },
    ]);
    await write(request, b);
    await page.reload();
    await open(page);
    await page.getByLabel('비워 둔 구간 선택').selectOption('r');
    await dragDates(page, '2026-09-14', '2026-09-16');
    await page.getByRole('button', { name: '비워 두기 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const edited = await state(request);
    expect(edited.data.reservedTimes).toEqual([
      { id: 'r', personId: 'a', start: '2026-09-14', end: '2026-09-16', label: '고객사 대기' },
    ]);
    await open(page);
    await page.getByLabel('비워 둔 구간 선택').selectOption('r');
    await page.getByRole('button', { name: '구간 해제', exact: true }).click();
    await expect(page.locator('.reserved-cell')).toHaveCount(0);
    expect((await state(request)).revision).toBe(edited.revision);
    await page.getByRole('button', { name: '비워 두기 해제 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.reservedTimes).toEqual([]);
    await visible(page, fixture());
    assertSchedule(saved.data, saved.schedule);
  },
);

test(
  '휴무·휴가·비워 두기를 건너뛰어 미루고 잘못된 목표 날짜는 확정 불가',
  { tag: '@scenario-C034' },
  async ({ page, request }) => {
    let b = withReservedTimes(fixture(), [
      { id: 'r', personId: 'a', start: '2026-09-09', end: '2026-09-09', label: '비움' },
    ]);
    b = prepareEdit(b, {
      ...b,
      holidays: [{ date: '2026-09-11', name: '회사 휴무' }],
      leaves: [{ id: 'l', personId: 'a', start: '2026-09-10', end: '2026-09-10', label: '휴가' }],
    });
    const before = await write(request, b);
    await page.reload();
    await open(page, 'shift');
    for (const end of ['2026-09-04', '2026-09-09', '2026-09-10', '2026-09-11']) {
      await dragDates(page, '2026-09-07', end);
      await expect(page.getByRole('button', { name: '전체 미루기 확정' })).toBeDisabled();
      await visible(page, before.data);
      await page.getByRole('button', { name: '다시 선택', exact: true }).click();
    }
    await dragDates(page, '2026-09-07', '2026-09-14');
    await expect(page.locator('.person-adjust-guide')).toContainText('2업무일 뒤로');
    await visible(page, shiftPeopleSchedule(before.data, [{ personId: 'a', days: 2 }], '2026-09-07'));
    await page.getByRole('button', { name: '전체 미루기 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const saved = await state(request);
    assertOthersUnchanged(before.data, saved.data, ['a']);
    assertSchedule(saved.data, saved.schedule);
    expect(saved.data.holidays).toEqual(before.data.holidays);
    expect(saved.data.leaves).toEqual(before.data.leaves);
    expect(saved.data.reservedTimes).toEqual(before.data.reservedTimes);
  },
);

test(
  '전체 미루기도 한 번의 드래그로 선택하며 후속 공동 업무의 다른 사람은 보존',
  { tag: '@scenario-C035' },
  async ({ page, request }) => {
    const b = fixture();
    b.tasks.push({ ...b.tasks[1], id: 'later', assigneeIds: ['a', 'b'], duration: 4 });
    const before = await write(request, b);
    await page.reload();
    await open(page, 'shift');
    await dragDates(page, '2026-09-07', '2026-09-10');
    const expected = shiftPeopleSchedule(before.data, [{ personId: 'a', days: 3 }], '2026-09-07');
    await visible(page, expected);
    await expect(page.locator('.person-adjust-guide')).toContainText('변경되는 업무 2개');
    await page.getByRole('button', { name: '전체 미루기 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const saved = await state(request);
    assertOthersUnchanged(before.data, saved.data, ['a']);
    assertSchedule(saved.data, saved.schedule);
    await visible(page, saved.data);
  },
);

test(
  '메인 미리보기 중 동시 수정은 409로 보호하고 상대 일정 표시',
  { tag: '@scenario-C036' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page, 'shift');
    await dragDates(page, '2026-09-07', '2026-09-10');
    const other = structuredClone(before.data);
    other.tasks[2].title = '다른 편집자의 변경';
    await write(request, other);
    await page.getByRole('button', { name: '전체 미루기 확정' }).click();
    await expect(page.getByRole('alert')).toContainText('다른 사람이');
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.tasks[2].title).toBe('다른 편집자의 변경');
    expect(saved.schedule).toEqual(before.schedule);
    await visible(page, saved.data);
  },
);

test(
  '메인 확정 연결 실패 후 선택 유지, 재시도는 한 번만 저장',
  { tag: '@scenario-C037' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page);
    await dragDates(page, '2026-09-09', '2026-09-11');
    await page.route('**/api/state?workspace=schedule-test', route =>
      route.request().method() === 'PUT' ? route.abort() : route.continue(),
    );
    await page.getByRole('button', { name: '비워 두기 확정' }).click();
    await expect(page.getByRole('alert')).toContainText('저장 결과');
    const notice = (await page.locator('.toast').boundingBox())!,
      guide = (await page.locator('.person-adjust-guide').boundingBox())!;
    expect(notice.y + notice.height).toBeLessThan(guide.y);
    await expect(page.locator('.person-selection-column')).toHaveAttribute('data-end', '2026-09-11');
    expect((await state(request)).revision).toBe(before.revision);
    await page.unroute('**/api/state?workspace=schedule-test');
    await page.getByRole('button', { name: '비워 두기 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    expect((await state(request)).revision).toBe(before.revision + 1);
  },
);

test(
  '모바일 터치 두 번으로 미루고 하루 비워 두기, 가로 넘침 없음',
  { tag: '@scenario-C038' },
  async ({ browser, page, request }, info) => {
    const context = await browser.newContext({
      storageState: await request.storageState(),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const mobile = await context.newPage();
    await mobile.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
    await mobile.goto(page.url());
    try {
      const before = await state(request);
      await open(mobile, 'shift');
      await mobile.locator('.timeline').evaluate(e => (e.scrollLeft = 168));
      const a = await point(mobile, '2026-09-07');
      await mobile.touchscreen.tap(a.x, a.y);
      const b = await point(mobile, '2026-09-09');
      await mobile.touchscreen.tap(b.x, b.y);
      await expect(mobile.getByRole('button', { name: '전체 미루기 확정' })).toBeInViewport();
      expect(await mobile.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await mobile.screenshot({ animations: 'disabled', path: info.outputPath('direct-mobile.png') });
      await mobile.getByRole('button', { name: '전체 미루기 확정' }).click();
      await expect(mobile.locator('.person-adjust-toolbar')).toHaveCount(0);
      const shifted = await state(request);
      expect(shifted.schedule).toEqual(
        calculateSchedule(shiftPeopleSchedule(before.data, [{ personId: 'a', days: 2 }], '2026-09-07')),
      );
      await open(mobile);
      const date = await point(mobile, '2026-09-09');
      await mobile.touchscreen.tap(date.x, date.y);
      await mobile.getByRole('button', { name: '비워 두기 확정' }).click();
      await expect(mobile.locator('.person-adjust-toolbar')).toHaveCount(0);
      const saved = await state(request);
      expect(saved.data.reservedTimes![0].start).toBe('2026-09-09');
      expect(saved.data.reservedTimes![0].end).toBe('2026-09-09');
      assertSchedule(saved.data, saved.schedule);
    } finally {
      await context.close();
    }
  },
);

test(
  '날짜 키보드 선택으로 기준과 목표를 정하고 취소할 수 있음',
  { tag: '@scenario-C039' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page, 'shift');
    await page.locator('.days button[data-date="2026-09-07"]').press('Enter');
    await page.locator('.days button[data-date="2026-09-09"]').press('Enter');
    await expect(page.getByRole('button', { name: '전체 미루기 확정' })).toBeEnabled();
    await visible(page, shiftPeopleSchedule(before.data, [{ personId: 'a', days: 2 }], '2026-09-07'));
    await page.keyboard.press('Escape');
    expect((await state(request)).revision).toBe(before.revision);
    await visible(page, before.data);
  },
);

test(
  '범위 배정에서 선택한 담당자·날짜를 메인 비워 두기로 이어서 확정',
  { tag: '@scenario-C040' },
  async ({ page, request }) => {
    const { selectRange } = await import('./rangeTestHelpers');
    const before = await state(request);
    await selectRange(page, 'pending', '2026-09-14', '2026-09-16');
    await page.getByRole('checkbox', { name: '최지우', exact: true }).check();
    await page.getByRole('button', { name: '이 구간 비워 두기' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: '최지우 일정 조정' })).toBeChecked();
    await expect(page.locator('.person-selection-column')).toHaveAttribute('data-start', '2026-09-14');
    await page.getByRole('button', { name: '비워 두기 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.reservedTimes![0].personId).toBe('c');
    assertOthersUnchanged(before.data, saved.data, ['c']);
  },
);

test(
  '선택 후 확대·축소해도 날짜와 막대 정렬 유지, 보조 입력도 배경을 가리지 않음',
  { tag: '@scenario-C041' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page);
    await dragDates(page, '2026-09-09', '2026-09-11');
    await page.getByLabel('시간 눈금').selectOption('26');
    expect(
      await page
        .locator('.reserved-cell')
        .first()
        .evaluate(e => parseFloat((e as HTMLElement).style.width)),
    ).toBe(76);
    const expected = withReservedTimes(before.data, [
      { id: 'r', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '여유 시간' },
    ]);
    await visible(page, expected, 26);
    await page.getByRole('button', { name: '날짜로 입력' }).click();
    await expect(page.getByRole('dialog')).toHaveAttribute('aria-modal', 'false');
    await expect(page.getByLabel('비워둘 시작일')).toHaveValue('2026-09-09');
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await visible(page, before.data, 26);
    expect((await state(request)).revision).toBe(before.revision);
  },
);

test(
  '메인 미리보기 중 워크스페이스 전환은 저장 없이 원래 일정 보존',
  { tag: '@scenario-C042' },
  async ({ page, request }) => {
    const created = await createOwnedWorkspace(request, '전환할 공간');
    const before = await state(request);
    await page.reload();
    await open(page);
    await dragDates(page, '2026-09-09', '2026-09-11');
    await page.goto(`/workspace/${created.workspaceId}`);
    await expect(page.getByLabel('워크스페이스: 전환할 공간', { exact: true })).toBeVisible();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    expect((await state(request)).revision).toBe(before.revision);
    expect(new URL(page.url()).pathname).toBe(`/workspace/${created.workspaceId}`);
  },
);

for (const overlap of [false, true])
  test(
    `메인 조작 혼합 반복: 비워 두기·미루기·휴무·휴가 ${overlap}`,
    { tag: '@scenario-C043' },
    async ({ page, request }, info) => {
      test.setTimeout(180000);
      const b = fixture();
      b.allowOverlap = overlap;
      await write(request, b);
      await page.reload();
      let checks = 0;
      const check = async () => {
        const saved = await state(request);
        assertSchedule(saved.data, saved.schedule);
        await visible(page, saved.data);
        checks++;
        return saved;
      };
      for (let i = 0; i < 2; i++) {
        await open(page);
        await dragDates(page, '2026-09-09', '2026-09-11');
        await page.getByRole('button', { name: '비워 두기 확정' }).click();
        await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
        await check();
        await page.locator('.days button[data-date="2026-09-08"]').click();
        await page.getByRole('button', { name: /^휴일/ }).click();
        await expect(page.getByRole('dialog')).not.toBeVisible();
        await check();
        await page.locator('.vacation-day[data-date="2026-09-10"]').click();
        await page.getByRole('checkbox', { name: /최지우/ }).check();
        await page.getByRole('button', { name: '적용', exact: true }).click();
        await expect(page.getByRole('dialog')).not.toBeVisible();
        await check();
        const before = await state(request);
        await open(page, 'shift');
        await dragDates(page, '2026-09-07', '2026-09-14');
        await page.getByRole('button', { name: '전체 미루기 확정' }).click();
        await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
        const moved = await check();
        assertOthersUnchanged(before.data, moved.data, ['a']);
        await page.locator('.days button[data-date="2026-09-08"]').click();
        await page.getByRole('button', { name: /^업무일/ }).click();
        await expect(page.getByRole('dialog')).not.toBeVisible();
        await check();
        await page.locator('.vacation-day[data-date="2026-09-10"]').click();
        await page.getByRole('checkbox', { name: /최지우/ }).uncheck();
        await page.getByRole('button', { name: '적용', exact: true }).click();
        await expect(page.getByRole('dialog')).not.toBeVisible();
        await check();
        await open(page);
        const option = await page.getByLabel('비워 둔 구간 선택').locator('option').nth(1).getAttribute('value');
        await page.getByLabel('비워 둔 구간 선택').selectOption(option!);
        await page.getByRole('button', { name: '구간 해제', exact: true }).click();
        await page.getByRole('button', { name: '비워 두기 해제 확정' }).click();
        await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
        await check();
        await page.reload();
        await page.locator('.task-row').first().waitFor();
        await check();
      }
      const { writeFile } = await import('node:fs/promises');
      await writeFile(info.outputPath('coverage.json'), JSON.stringify({ overlap, savedScreenChecks: checks }));
    },
  );

for (const mode of ['reserve', 'shift'] as const)
  test(
    `메인 ${mode} 가장자리 자동 스크롤과 화면 밖 드롭 취소`,
    { tag: '@scenario-C044' },
    async ({ page, request }) => {
      const before = await state(request);
      await page.setViewportSize({ width: 1000, height: 800 });
      await open(page, mode);
      const a = await point(page, '2026-09-09');
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      const timeline = page.locator('.timeline'),
        box = (await timeline.boundingBox())!;
      const initial = await timeline.evaluate(e => e.scrollLeft);
      await page.mouse.move(box.x + box.width - 8, a.y, { steps: 8 });
      await expect.poll(() => timeline.evaluate(e => e.scrollLeft)).toBeGreaterThan(initial + 120);
      await page.mouse.move(box.x + 10, a.y, { steps: 4 });
      await page.mouse.up();
      await expect(page.locator('.person-selection-column')).toHaveCount(0);
      await visible(page, before.data);
      expect((await state(request)).revision).toBe(before.revision);
      await page.keyboard.press('Escape');
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    },
  );

test(
  '조정 중 포인터 취소와 저장 중 중복 클릭은 추가 저장하지 않음',
  { tag: '@scenario-C045' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page);
    await dragDates(page, '2026-09-09', '2026-09-11', false);
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 })));
    await page.mouse.up();
    await expect(page.locator('.person-selection-column')).toHaveCount(0);
    await visible(page, before.data);
    await dragDates(page, '2026-09-09', '2026-09-11');
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    let writes = 0;
    await page.route('**/api/state?workspace=schedule-test', async route => {
      if (route.request().method() === 'PUT') {
        writes++;
        await gate;
      }
      await route.continue();
    });
    try {
      await page.getByRole('button', { name: '비워 두기 확정' }).click();
      await expect(page.getByRole('button', { name: '비워 두기 확정' })).toBeDisabled();
      await expect(page.getByRole('checkbox', { name: '김하늘 일정 조정' })).toBeDisabled();
      await page.locator('.days button[data-date="2026-09-18"]').press('Enter');
      await expect(page.locator('.person-selection-column')).toHaveAttribute('data-end', '2026-09-11');
      await page.keyboard.press('Escape');
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(1);
      expect(writes).toBe(1);
    } finally {
      release();
    }
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    expect((await state(request)).revision).toBe(before.revision + 1);
    expect(writes).toBe(1);
  },
);

test(
  '미리보기 중 카테고리를 접고 펼쳐도 선택과 변경 날짜 유지',
  { tag: '@scenario-C046' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page, 'shift');
    await dragDates(page, '2026-09-07', '2026-09-10');
    await page.locator('.group-toggle').first().click();
    await expect(page.locator('.task-row')).toHaveCount(0);
    await page.locator('.group-toggle').first().click();
    await expect(page.locator('.task-row')).toHaveCount(before.data.tasks.length);
    await visible(page, shiftPeopleSchedule(before.data, [{ personId: 'a', days: 3 }], '2026-09-07'));
    await expect(page.getByRole('button', { name: '전체 미루기 확정' })).toBeEnabled();
    await page.keyboard.press('Escape');
    expect((await state(request)).revision).toBe(before.revision);
  },
);
