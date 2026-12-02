import { test, expect, type Page } from './scheduleFixtures';
import { fixture, state, write, row, selectRange } from './rangeTestHelpers';
import { dragHeader, selectAdjustmentPeople } from './productHelpers';
import { applyPersonChange, type PersonChange } from '../src/personChanges';
import { withVacationDay } from '../src/calendar';
import {
  calculateSchedule,
  prepareEdit,
  createMovePlan,
  resizeScope,
  unassignScope,
  setOverlapMode,
} from '../src/scheduling';
import { withReservedTimes } from '../src/personSchedule';
import { assignDateRange, rangeWorkDates } from '../src/rangeAssignment';
import { replayIntent } from '../src/editing';
import { personTaskDates, type Board } from '../src/types';
import { assertSchedule, assertOthersUnchanged } from './scheduleInvariants';

const option = (page: Page) => page.getByRole('checkbox', { name: '휴가에 맞춰 일정 자동 조정', exact: true });
const change = (mode: 'reserve' | 'shift', personIds = ['a', 'b']): PersonChange => ({
  mode,
  personId: personIds[0],
  personIds,
  id: 'batch',
  start: '2026-09-09',
  end: '2026-09-11',
  label: '여유 시간',
});
function shared(overlap = false) {
  const b = fixture();
  b.allowOverlap = overlap;
  b.tasks.push({
    ...b.tasks[1],
    id: 'shared',
    title: '함께 하는 업무',
    assigneeIds: ['a', 'b', 'c'],
    duration: 4,
    earliestStart: '2026-09-23',
  });
  return b;
}
async function visible(page: Page, board: Board) {
  await expect(page.locator('.task-row')).toHaveCount(board.tasks.length);
  const expected = calculateSchedule(board),
    tasks = new Map(board.tasks.map(t => [t.id, t]));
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
  for (const r of rows)
    for (const person of tasks.get(r.id)!.assigneeIds) {
      const actual = r.bars
        .filter(b => b.person === person)
        .flatMap(b => days.slice(days.indexOf(b.date), days.indexOf(b.date) + Math.round((b.width + 6) / 42)));
      expect(actual).toEqual(personTaskDates(tasks.get(r.id)!, expected[r.id], person).filter(d => days.includes(d)));
    }
}
async function open(page: Page, mode = 'reserve', people = ['a', 'b']) {
  await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
  await selectAdjustmentPeople(page, people);
  if (mode === 'shift') await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
}
async function vacation(page: Page, date = '2026-09-09') {
  await page.locator(`.vacation-day[data-date="${date}"]`).click();
}
async function applyVacation(page: Page) {
  await page.getByRole('button', { name: '적용', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test.beforeEach(async ({ page, request }) => {
  await write(request, shared());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto('/workspace/schedule-test');
});

for (const overlap of [false, true])
  for (const mode of ['reserve', 'shift'] as const)
    test(
      `두 명 ${mode} 실시간 미리보기·한 번 저장·한 번 되돌리기·새로고침 ${overlap}`,
      { tag: '@scenario-C087' },
      async ({ page, request }, info) => {
        const before = await write(request, shared(overlap));
        await page.reload();
        await open(page, mode);
        await expect(page.getByRole('group', { name: '타임라인 조정 방식' }).getByRole('button')).toHaveText([
          '비워 두기',
          '전체 미루기',
        ]);
        await dragHeader(page, '2026-09-09', '2026-09-11', false);
        const expected = applyPersonChange(before.data, change(mode)).board;
        await visible(page, expected);
        expect((await state(request)).revision).toBe(before.revision);
        await page.mouse.up();
        await page.screenshot({ path: info.outputPath(`multi-${mode}.png`) });
        await page
          .getByRole('button', { name: mode === 'reserve' ? '비워 두기 확정' : '전체 미루기 확정', exact: true })
          .click();
        await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
        const saved = await state(request);
        expect(saved.revision).toBe(before.revision + 1);
        assertSchedule(saved.data, saved.schedule);
        assertOthersUnchanged(before.data, saved.data, ['a', 'b']);
        if (mode === 'reserve')
          expect(saved.data.reservedTimes!.map((r: any) => r.personId).sort()).toEqual(['a', 'b']);
        await visible(page, saved.data);
        await page.getByLabel('내 변경 되돌리기').click();
        await expect.poll(async () => (await state(request)).revision).toBe(saved.revision + 1);
        expect((await state(request)).schedule).toEqual(before.schedule);
        await page.reload();
        await visible(page, before.data);
      },
    );

test(
  '선택 해제·담당자 추가·취소는 원본을 보존하며 미리보기만 변경',
  { tag: '@scenario-C088' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page);
    await dragHeader(page, '2026-09-09', '2026-09-11');
    await selectAdjustmentPeople(page, []);
    await expect(page.getByRole('button', { name: '비워 두기 확정' })).toBeDisabled();
    await visible(page, before.data);
    await selectAdjustmentPeople(page, ['b', 'c']);
    await visible(page, applyPersonChange(before.data, change('reserve', ['b', 'c'])).board);
    await page.keyboard.press('Escape');
    await visible(page, before.data);
    expect((await state(request)).revision).toBe(before.revision);
  },
);

test(
  '일괄 미루기는 담당자별 달력을 사용하며 날짜 입력으로 전환해도 미리보기 유지',
  { tag: '@scenario-C089' },
  async ({ page, request }) => {
    const b = shared();
    b.leaves = [{ id: 'l', personId: 'b', start: '2026-09-09', end: '2026-09-09', label: '휴가' }];
    const before = await write(request, prepareEdit(shared(), b));
    await page.reload();
    await open(page, 'shift');
    await dragHeader(page, '2026-09-07', '2026-09-11');
    await expect(page.locator('.person-adjust-guide')).toContainText('김하늘 4업무일 뒤로 · 이도윤 3업무일 뒤로');
    const expected = applyPersonChange(before.data, { ...change('shift'), start: '2026-09-07' }).board;
    await visible(page, expected);
    await page.getByRole('button', { name: '날짜로 입력' }).click();
    await visible(page, expected);
    await expect(page.getByRole('checkbox', { name: '이도윤 일정 조정' })).toBeChecked();
    await page.getByRole('button', { name: '전체 미루기 적용' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await visible(page, expected);
  },
);

test(
  '한 명의 불가능한 목표·겹친 비워 두기는 부분 저장 없이 차단',
  { tag: '@scenario-C090' },
  async ({ page, request }) => {
    const before = await write(
      request,
      withReservedTimes(shared(), [{ id: 'r', personId: 'b', start: '2026-09-11', end: '2026-09-11', label: '대기' }]),
    );
    await page.reload();
    await open(page, 'shift');
    await dragHeader(page, '2026-09-09', '2026-09-11');
    await expect(page.getByRole('alert')).toContainText('이도윤');
    await expect(page.getByRole('button', { name: '전체 미루기 확정' })).toBeDisabled();
    await visible(page, before.data);
    await page.getByRole('button', { name: '비워 두기', exact: true }).click();
    await dragHeader(page, '2026-09-09', '2026-09-11');
    await expect(page.getByRole('alert')).toContainText('이미 비워 둔');
    await expect(page.getByRole('button', { name: '비워 두기 확정' })).toBeDisabled();
    expect((await state(request)).revision).toBe(before.revision);
  },
);

test(
  '배정 없는 담당자는 안내하고 다른 선택자의 일정만 함께 이동',
  { tag: '@scenario-C091' },
  async ({ page, request }) => {
    const b = fixture();
    b.tasks = b.tasks.filter(t => !t.assigneeIds.includes('b'));
    const before = await write(request, b);
    await page.reload();
    await open(page, 'shift');
    await dragHeader(page, '2026-09-09', '2026-09-11');
    await expect(page.locator('.person-adjust-guide')).toContainText('이도윤 이동할 배정 없음');
    await page.getByRole('button', { name: '전체 미루기 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const saved = await state(request);
    assertSchedule(saved.data, saved.schedule);
    assertOthersUnchanged(before.data, saved.data, ['a']);
  },
);

for (const mode of ['reserve', 'shift'])
  test(`다중 담당자 직접 날짜 입력 ${mode}`, { tag: '@scenario-C092' }, async ({ page, request }) => {
    const before = await state(request);
    await open(page, mode);
    await page.getByRole('button', { name: '날짜로 입력' }).click();
    if (mode === 'reserve') {
      await page.getByLabel('비워둘 시작일').fill('2026-09-09');
      await page.getByLabel('비워둘 종료일').fill('2026-09-11');
      await page.getByLabel('비워 두기 메모').fill('함께 대기');
    } else await page.getByLabel('미룰 업무일 수').fill('3');
    await page
      .getByRole('button', { name: mode === 'reserve' ? '비워 두기 저장' : '전체 미루기 적용', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.revision).toBe(before.revision + 1);
    assertSchedule(saved.data, saved.schedule);
    assertOthersUnchanged(before.data, saved.data, ['a', 'b']);
    if (mode === 'reserve')
      expect(saved.data.reservedTimes!.map((r: any) => r.label)).toEqual(['함께 대기', '함께 대기']);
  });

for (const overlap of [false, true])
  test(
    `휴가 자동 조정 끄기·켜기·끄기·삭제 시 실제 일정 ${overlap}`,
    { tag: '@scenario-C093' },
    async ({ page, request }, info) => {
      const before = await write(request, shared(overlap));
      await page.reload();
      await vacation(page);
      await expect(page.getByRole('button', { name: '이 날짜 비워 두기' })).toHaveCount(0);
      await expect(option(page)).toBeChecked();
      await page.getByRole('checkbox', { name: '김하늘', exact: true }).check();
      await option(page).uncheck();
      await expect(page.getByRole('dialog')).toContainText('배정된 일정은 유지');
      await page.screenshot({ path: info.outputPath('leave-keep-schedule.png') });
      await applyVacation(page);
      let saved = await state(request);
      expect(saved.data.leaves[0].reschedule).toBe(false);
      expect(saved.schedule).toEqual(before.schedule);
      await visible(page, saved.data);
      await page.reload();
      await vacation(page);
      await expect(option(page)).not.toBeChecked();
      await option(page).check();
      await applyVacation(page);
      saved = await state(request);
      expect(saved.schedule['a-work'].dates).not.toContain('2026-09-09');
      assertSchedule(saved.data, saved.schedule);
      await vacation(page);
      await option(page).uncheck();
      await applyVacation(page);
      saved = await state(request);
      assertSchedule(saved.data, saved.schedule);
      assertOthersUnchanged(before.data, saved.data, []);
      await vacation(page);
      await page.getByRole('checkbox', { name: '김하늘', exact: true }).uncheck();
      await applyVacation(page);
      saved = await state(request);
      expect(saved.data.leaves).toEqual([]);
      assertSchedule(saved.data, saved.schedule);
      assertOthersUnchanged(before.data, saved.data, []);
    },
  );

test(
  '긴 휴가 중 하루만 일정 유지로 바꾸면 앞뒤 휴가와 이름 보존',
  { tag: '@scenario-C094' },
  async ({ page, request }) => {
    const b = fixture();
    b.leaves = [{ id: 'long', personId: 'a', start: '2026-09-07', end: '2026-09-11', label: '여름휴가' }];
    await write(request, b);
    await page.reload();
    await vacation(page);
    await option(page).uncheck();
    await applyVacation(page);
    const saved = await state(request);
    const sorted = [...saved.data.leaves].sort((a: any, b: any) => a.start.localeCompare(b.start));
    expect(sorted.map((l: any) => [l.start, l.end, l.label, l.reschedule !== false])).toEqual([
      ['2026-09-07', '2026-09-08', '여름휴가', true],
      ['2026-09-09', '2026-09-09', '여름휴가', false],
      ['2026-09-10', '2026-09-11', '여름휴가', true],
    ]);
    assertSchedule(saved.data, saved.schedule);
    expect(saved.schedule['a-work'].dates[0]).toBe('2026-09-09');
    await visible(page, saved.data);
  },
);

test(
  '같은 날짜의 혼합 휴가 옵션은 수정 전까지 보존하고 체크하면 함께 적용',
  { tag: '@scenario-C095' },
  async ({ page, request }) => {
    const b = fixture();
    b.leaves = ['a', 'b'].map(personId => ({
      id: personId,
      personId,
      start: '2026-09-09',
      end: '2026-09-09',
      label: '휴가',
      ...(personId === 'a' ? { reschedule: false } : {}),
    }));
    const before = await write(request, b);
    await page.reload();
    await vacation(page);
    await expect(option(page)).toBeChecked({ indeterminate: true });
    await applyVacation(page);
    expect((await state(request)).data.leaves).toEqual(before.data.leaves);
    await vacation(page);
    await option(page).click();
    await applyVacation(page);
    const saved = await state(request);
    expect(saved.data.leaves.every((l: any) => l.reschedule !== false)).toBe(true);
    assertSchedule(saved.data, saved.schedule);
  },
);

test('휴가 날짜 드래그와 보조 입력도 일정 유지 선택을 보존', { tag: '@scenario-C096' }, async ({ page, request }) => {
  const before = await state(request);
  await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
  await option(page).uncheck();
  await dragHeader(page, '2026-09-09', '2026-09-11');
  await visible(page, before.data);
  await page.getByRole('button', { name: '날짜로 입력' }).click();
  await expect(option(page)).not.toBeChecked();
  await page.getByRole('button', { name: '휴가 저장' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  let saved = await state(request);
  expect(saved.schedule).toEqual(before.schedule);
  expect(saved.data.leaves[0].reschedule).toBe(false);
  await vacation(page);
  await page.getByRole('button', { name: /휴가 구간 수정/ }).click();
  await expect(option(page)).not.toBeChecked();
  await dragHeader(page, '2026-09-14', '2026-09-16');
  await page.getByRole('button', { name: '휴가 확정', exact: true }).click();
  await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
  saved = await state(request);
  expect(saved.data.leaves[0].reschedule).toBe(false);
  expect(saved.schedule).toEqual(before.schedule);
});

test(
  '일정 유지 휴가 날짜에 실제 범위 배정과 개별 막대 이동 가능',
  { tag: '@scenario-C097' },
  async ({ page, request }) => {
    const b = fixture();
    b.leaves = [{ id: 'l', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '휴가', reschedule: false }];
    await write(request, b);
    await page.reload();
    await selectRange(page, 'pending', '2026-09-09', '2026-09-11');
    await page.getByRole('checkbox', { name: '김하늘', exact: true }).check();
    await page.getByRole('button', { name: '이 구간에 배정' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    let saved = await state(request);
    expect(saved.schedule.pending.personDates!.a).toEqual(['2026-09-09', '2026-09-10', '2026-09-11']);
    assertSchedule(saved.data, saved.schedule);
    const bar = row(page, 'pending').locator('.task-bar[data-people="a"]').first(),
      box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 52, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => (await state(request)).revision).toBe(saved.revision + 1);
    saved = await state(request);
    expect(saved.schedule.pending.start).toBe('2026-09-10');
    assertSchedule(saved.data, saved.schedule);
  },
);

test(
  '두 명 미루기 충돌 후 재적용은 동료 메모 보존하고 한 번만 이동',
  { tag: '@scenario-C098' },
  async ({ page, request }) => {
    const before = await state(request);
    await open(page, 'shift');
    await dragHeader(page, '2026-09-09', '2026-09-11');
    const latest = structuredClone(before.data);
    latest.tasks[0].notes = '동료가 남긴 메모';
    await write(request, latest);
    await page.getByRole('button', { name: '전체 미루기 확정' }).click();
    await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await page.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.tasks[0].notes).toBe('동료가 남긴 메모');
    expect(saved.schedule).toEqual(calculateSchedule(applyPersonChange(latest, change('shift')).board));
  },
);

test(
  '휴가 옵션 충돌 복구는 동료의 다른 담당자 휴가 선택 보존',
  { tag: '@scenario-C099' },
  async ({ page, request }) => {
    const before = await state(request);
    await vacation(page);
    await page.getByRole('checkbox', { name: '김하늘', exact: true }).check();
    await option(page).uncheck();
    const latest = withVacationDay(before.data, '2026-09-09', ['b']);
    await write(request, prepareEdit(before.data, latest));
    await page.getByRole('button', { name: '적용', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await page.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.leaves.find((l: any) => l.personId === 'a')!.reschedule).toBe(false);
    expect(saved.data.leaves.find((l: any) => l.personId === 'b')!.reschedule).not.toBe(false);
    assertSchedule(saved.data, saved.schedule);
  },
);

for (const width of [390, 768])
  test(`작은 화면 다중 체크와 휴가 옵션 넘침 없이 사용 ${width}`, { tag: '@scenario-C100' }, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByRole('checkbox', { name: '이도윤 일정 조정' })).toBeInViewport();
    await page.locator('.days button[data-date="2026-09-09"]').press('Enter');
    await expect(page.getByRole('button', { name: '비워 두기 확정' })).toBeInViewport();
    await page.screenshot({ path: info.outputPath('mobile-multi.png') });
    await page.keyboard.press('Escape');
    await vacation(page);
    await option(page).uncheck();
    await expect(page.getByRole('button', { name: '적용', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });

test('휴가 옵션 동시 변경 충돌을 자동으로 덮어쓰지 않음', () => {
  const base = fixture();
  base.leaves = [{ id: 'l', personId: 'a', start: '2026-09-09', end: '2026-09-09', label: '휴가' }];
  const latest = { ...base, leaves: [] };
  expect(() =>
    replayIntent(latest, { kind: 'vacation-day', date: '2026-09-09', people: ['a'], rescheduling: { a: false } }, base),
  ).toThrow('다른 사람도');
});

test('범위 배정에서 여러 명 선택 후 비워 두기로 이어가기', { tag: '@scenario-C101' }, async ({ page, request }) => {
  await selectRange(page, 'pending', '2026-09-09', '2026-09-11');
  for (const name of ['김하늘', '최지우']) await page.getByRole('checkbox', { name, exact: true }).check();
  await page.getByRole('button', { name: '이 구간 비워 두기' }).click();
  await expect(page.getByRole('checkbox', { name: '김하늘 일정 조정' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: '최지우 일정 조정' })).toBeChecked();
  await page.getByRole('button', { name: '비워 두기 확정' }).click();
  await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
  expect((await state(request)).data.reservedTimes!.map((r: any) => r.personId).sort()).toEqual(['a', 'c']);
});

for (const overlap of [false, true])
  test(
    `다중 조정·휴가 옵션·휴무·개별 드래그·일수·배정 해제 혼합 반복 ${overlap}`,
    { tag: '@scenario-C102' },
    async ({ page, request }, info) => {
      test.setTimeout(180000);
      let current = await write(request, shared(overlap));
      let checks = 0;
      const trace: unknown[] = [];
      const check = async (next: Board, label: string) => {
        assertSchedule(next);
        current = await write(request, next);
        assertSchedule(current.data, current.schedule);
        await page.reload();
        await expect(page.locator('.task-row')).toHaveCount(next.tasks.length);
        await visible(page, next);
        trace.push({ label, revision: current.revision });
        checks++;
      };
      for (let cycle = 0; cycle < 3; cycle++) {
        const b = current.data,
          dates = calculateSchedule(b)['a-work'].dates,
          date = dates[1];
        const selected = b.leaves.filter(l => l.start <= date && date <= l.end).map(l => l.personId);
        const shown = prepareEdit(
          b,
          withVacationDay(b, date, [...new Set([...selected, 'a', 'b'])], { a: false, b: false }),
        );
        expect(calculateSchedule(shown)).toEqual(current.schedule);
        await check(shown, '표시 전용 휴가');
        await check(
          prepareEdit(current.data, withVacationDay(current.data, date, ['a', 'b'], { a: true, b: false })),
          '혼합 휴가',
        );
        const gap = rangeWorkDates(current.data, '2026-09-14', '2026-09-16')[cycle];
        await check(
          applyPersonChange(current.data, { ...change('reserve'), id: `batch-${cycle}`, start: gap, end: gap }).board,
          '두 명 비워 두기',
        );
        await check(applyPersonChange(current.data, { ...change('shift'), shiftDays: 2 }).board, '두 명 전체 미루기');
        const holiday = { date: '2026-09-18', name: '회사 휴무' };
        await check(prepareEdit(current.data, { ...current.data, holidays: [holiday] }), '휴무일 지정');
        await check(
          prepareEdit(current.data, {
            ...current.data,
            leaves: current.data.leaves.map(l => ({ ...l, reschedule: false })),
          }),
          '모든 휴가 일정 유지',
        );
        const target = rangeWorkDates(current.data, '2026-09-07', '2026-09-30', 'a')[cycle];
        await check(createMovePlan(current.data, 'a-work', ['a'])(target), '한 사람 개별 이동');
        await check(resizeScope(current.data, 'a-work', ['a'], 1), '개별 일수 증가');
        await check(resizeScope(current.data, 'a-work', ['a'], -1), '개별 일수 감소');
        await check(withReservedTimes(current.data, []), '비워 두기 해제');
        await check(prepareEdit(current.data, { ...current.data, holidays: [], leaves: [] }), '휴가와 휴무 해제');
        await check(assignDateRange(current.data, 'pending', ['a', 'b'], '2026-09-09', '2026-09-11'), '두 명 새 배정');
        await check(unassignScope(current.data, 'pending', ['a', 'b']), '두 명 배정 해제');
        await check(setOverlapMode(current.data, !current.data.allowOverlap), '겹치기 전환');
      }
      const { writeFile } = await import('node:fs/promises');
      await writeFile(info.outputPath('mixed-coverage.json'), JSON.stringify({ checks, trace }, null, 2));
    },
  );

test(
  '휴가 옵션을 먼저 고르고 담당자를 다시 체크해도 선택한 옵션 적용',
  { tag: '@scenario-C103' },
  async ({ page, request }) => {
    const b = fixture();
    b.leaves = [{ id: 'l', personId: 'a', start: '2026-09-09', end: '2026-09-09', label: '휴가' }];
    await write(request, b);
    await page.reload();
    await vacation(page);
    const person = page.getByRole('checkbox', { name: '김하늘', exact: true });
    await person.uncheck();
    await option(page).uncheck();
    await person.check();
    await expect(option(page)).not.toBeChecked();
    await applyVacation(page);
    expect((await state(request)).data.leaves[0].reschedule).toBe(false);
  },
);

test(
  '기존 휴가의 날짜와 옵션을 드래그에서 변경한 뒤 보조 입력으로 이어도 유지',
  { tag: '@scenario-C104' },
  async ({ page, request }) => {
    const b = fixture();
    b.leaves = [{ id: 'l', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '휴가' }];
    await write(request, b);
    await page.reload();
    await vacation(page);
    await page.getByRole('button', { name: /휴가 구간 수정/ }).click();
    await option(page).uncheck();
    await dragHeader(page, '2026-09-14', '2026-09-16');
    await page.getByRole('button', { name: '날짜로 입력' }).click();
    await expect(option(page)).not.toBeChecked();
    await expect(page.getByLabel('시작일', { exact: true })).toHaveValue('2026-09-14');
    await page.getByRole('button', { name: '휴가 저장' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.leaves[0]).toMatchObject({ start: '2026-09-14', end: '2026-09-16', reschedule: false });
    assertSchedule(saved.data, saved.schedule);
    // Deleting targets the saved interval, even when its edit fields are invalid.
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
    await page.getByLabel('기존 휴가 선택').selectOption('l');
    await page.getByRole('button', { name: '날짜로 입력' }).click();
    const dialog = page.getByRole('dialog', { name: '휴가 수정', exact: true });
    await dialog.getByLabel('시작일', { exact: true }).fill('');
    await expect(dialog.getByRole('button', { name: '휴가 저장' })).toBeDisabled();
    await dialog.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const deleted = await state(request);
    expect(deleted.data.leaves).toEqual([]);
    expect(deleted.schedule).toEqual(saved.schedule);
    expect(deleted.revision).toBe(saved.revision + 1);
    await page.reload();
    await expect(page.locator('.vacation-chip')).toHaveCount(0);
    expect(errors).toEqual([]);
  },
);
