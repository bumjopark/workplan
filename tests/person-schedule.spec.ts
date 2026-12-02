import { createOwnedWorkspace } from './productHelpers';
import { selectAdjustmentPeople } from './productHelpers';
import { expect, test } from './scheduleFixtures';
import { createMovePlan, prepareEdit } from '../src/scheduling';
import { withReservedTimes, shiftPeopleSchedule } from '../src/personSchedule';
import { assignDateRange, rangeWorkDates } from '../src/rangeAssignment';
import { personTaskDates, type Board } from '../src/types';
import { assertSchedule, assertOthersUnchanged } from './scheduleInvariants';
import { fixture, state, write, row, selectRange } from './rangeTestHelpers';

const buffer = { id: 'r', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '고객사 대기' };
const shared = (): Board => {
  const b = fixture();
  b.tasks[1].assigneeIds = ['a', 'b'];
  b.tasks[1].duration = 3;
  b.tasks[2].earliestStart = '2026-09-16';
  return b;
};
async function open(page: any, tab = 'reserve') {
  await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
  await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
  if (tab === 'shift') await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
}
async function uiReserve(page: any, start = '2026-09-09', end = '2026-09-11') {
  await open(page);
  await selectAdjustmentPeople(page, ['a']);
  await page.getByLabel('비워둘 시작일').fill(start);
  await page.getByLabel('비워둘 종료일').fill(end);
  await page.getByRole('button', { name: '비워 두기 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
}

test.beforeEach(async ({ page, request }) => {
  await write(request, shared());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
});

for (const overlap of [false, true])
  test(
    `비워 두기 등록·수정·해제와 공동 업무 개별 보존 ${overlap}`,
    { tag: '@scenario-C120' },
    async ({ page, request }) => {
      const b = shared();
      b.allowOverlap = overlap;
      const before = await write(request, b);
      await page.goto('/workspace/schedule-test');
      await uiReserve(page);
      let saved = await state(request);
      assertSchedule(saved.data, saved.schedule);
      assertOthersUnchanged(before.data, saved.data, ['a']);
      expect(saved.schedule['a-work'].personDates!.a).toEqual(['2026-09-07', '2026-09-08', '2026-09-14']);
      await expect(page.locator('.reserved-chip')).toHaveCount(3);
      await expect(row(page, 'a-work').locator('.reserved-cell')).toHaveCount(1);
      await page.reload();
      await expect(page.locator('.reserved-chip')).toHaveCount(3);
      await open(page);
      await page.getByRole('button', { name: '2026-09-09 비워 두기 수정', exact: true }).click();
      await page.getByLabel('비워둘 종료일').fill('2026-09-14');
      await page.getByRole('button', { name: '구간 수정', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      saved = await state(request);
      expect(saved.schedule['a-work'].personDates!.a.at(-1)).toBe('2026-09-15');
      assertOthersUnchanged(before.data, saved.data, ['a']);
      await open(page);
      await page.getByRole('button', { name: '2026-09-09 비워 두기 해제', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      saved = await state(request);
      for (const task of before.data.tasks)
        for (const p of task.assigneeIds)
          expect(
            personTaskDates(
              saved.data.tasks.find((t: any) => t.id === task.id)!,
              saved.schedule[task.id],
              p,
            ),
          ).toEqual(personTaskDates(task, before.schedule[task.id], p));
    },
  );

test(
  '빈칸 드래그에서 비워 두기로 전환하면 날짜·담당자 유지, 취소는 저장 없음',
  { tag: '@scenario-C121' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    const before = await state(request);
    await selectRange(page, 'pending', '2026-09-14', '2026-09-16');
    await page.getByRole('checkbox', { name: '최지우', exact: true }).check();
    await page.getByRole('button', { name: '이 구간 비워 두기', exact: true }).click();
    await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: '최지우 일정 조정' })).toBeChecked();
    await expect(page.getByLabel('비워둘 시작일')).toHaveValue('2026-09-14');
    await expect(page.getByLabel('비워둘 종료일')).toHaveValue('2026-09-16');
    await page.keyboard.press('Escape');
    expect((await state(request)).revision).toBe(before.revision);
    await expect(page.locator('.range-selection-cell')).toHaveCount(0);
  },
);

test(
  '비워 둔 날짜는 드래그 금지, 범위 배정 제외, 휴가·휴무 취소 뒤에도 유지',
  { tag: '@scenario-C122' },
  async ({ page, request }) => {
    let b = withReservedTimes(shared(), [buffer]);
    b = prepareEdit(b, {
      ...b,
      holidays: [{ date: '2026-09-10', name: '휴무' }],
      leaves: [{ id: 'l', personId: 'a', start: '2026-09-08', end: '2026-09-10', label: '연차' }],
    });
    let saved = await write(request, b);
    expect(() => createMovePlan(b, 'a-work', ['a'])('2026-09-11')).toThrow('비워');
    await page.goto('/workspace/schedule-test');
    await selectRange(page, 'pending', '2026-09-07', '2026-09-14');
    await page.getByRole('checkbox', { name: '김하늘', exact: true }).check();
    await page.getByRole('button', { name: '이 구간에 배정' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    saved = await state(request);
    expect(saved.schedule.pending.personDates!.a).toEqual(['2026-09-07', '2026-09-14']);
    saved = await write(request, prepareEdit(saved.data, { ...saved.data, holidays: [], leaves: [] }));
    assertSchedule(saved.data, saved.schedule);
    expect(saved.data.reservedTimes).toEqual([buffer]);
    expect(saved.schedule.pending.personDates!.a).not.toContain('2026-09-09');
  },
);

for (const overlap of [false, true])
  test(
    `전체 미루기: 빈 간격·분할·다른 사람·달력 보존 ${overlap}`,
    { tag: '@scenario-C123' },
    async ({ page, request }, info) => {
      let b = shared();
      b.allowOverlap = overlap;
      b = withReservedTimes(b, [buffer]);
      b = assignDateRange(b, 'pending', ['a'], '2026-09-17', '2026-09-18');
      b = prepareEdit(b, {
        ...b,
        holidays: [{ date: '2026-09-21', name: '회사 휴무' }],
        leaves: [{ id: 'l', personId: 'a', start: '2026-09-22', end: '2026-09-22', label: '연차' }],
      });
      const before = await write(request, b);
      await page.goto('/workspace/schedule-test');
      await open(page, 'shift');
      await page.getByLabel('미룰 업무일 수').fill('3');
      await expect(page.getByRole('region', { name: '변경 미리보기' })).toContainText('업무일 뒤로');
      expect((await state(request)).revision).toBe(before.revision);
      await page.screenshot({ path: info.outputPath('shift-preview.png') });
      await page.getByRole('button', { name: '전체 미루기 적용' }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      const saved = await state(request);
      assertSchedule(saved.data, saved.schedule);
      assertOthersUnchanged(before.data, saved.data, ['a']);
      expect(saved.data.reservedTimes).toEqual(before.data.reservedTimes);
      expect(saved.data.leaves).toEqual(before.data.leaves);
      expect(saved.data.holidays).toEqual(before.data.holidays);
      for (const t of before.data.tasks.filter((t: any) => t.assigneeIds.includes('a')))
        for (const [i, date] of personTaskDates(t, before.schedule[t.id], 'a').entries()) {
          let d = date;
          for (let n = 0; n < 3;) {
            const x = new Date(d + 'T12:00:00Z');
            x.setUTCDate(x.getUTCDate() + 1);
            d = x.toISOString().slice(0, 10);
            if (rangeWorkDates(before.data, d, d, 'a').length) n++;
          }
          expect(saved.schedule[t.id].personDates!.a[i]).toBe(d);
        }
      await page.reload();
      await expect(page.locator('.reserved-chip')).toHaveCount(3);
      await page.getByRole('button', { name: '일정표 메뉴' }).click();
      await page.getByRole('button', { name: '변경 내역', exact: true }).click();
      page.once('dialog', d => d.accept());
      await page.getByRole('button', { name: '되돌리기', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      expect((await state(request)).data).toEqual(before.data);
    },
  );

test(
  '기준일 이후만 미루면 진행한 부분과 다른 사람은 그대로 남음',
  { tag: '@scenario-C124' },
  async ({ page, request }) => {
    const before = await state(request);
    await page.goto('/workspace/schedule-test');
    await open(page, 'shift');
    await page.getByLabel('미룰 업무일 수').fill('2');
    await page.getByLabel('미룰 일정 범위').selectOption('from');
    await page.getByLabel('미루기 기준일').fill('2026-09-09');
    await page.getByRole('button', { name: '전체 미루기 적용' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.schedule['a-work'].personDates!.a).toEqual(['2026-09-07', '2026-09-08', '2026-09-11']);
    assertOthersUnchanged(before.data, saved.data, ['a']);
    assertSchedule(saved.data, saved.schedule);
  },
);

test(
  '겹친 비워 두기·기간 오류·일정 없는 담당자·2100년 초과는 저장하지 않음',
  { tag: '@scenario-C125' },
  async ({ page, request }) => {
    await write(request, withReservedTimes(shared(), [buffer]));
    await page.goto('/workspace/schedule-test');
    await open(page);
    const before = await state(request);
    await page.getByLabel('비워둘 시작일').fill('2026-09-09');
    await page.getByLabel('비워둘 종료일').fill('2026-09-10');
    await expect(page.getByRole('alert')).toContainText('겹칩니다');
    await expect(page.getByRole('button', { name: '비워 두기 저장' })).toBeDisabled();
    await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
    await page.getByLabel('미룰 업무일 수').fill('0');
    await expect(page.getByRole('button', { name: '전체 미루기 적용' })).toBeDisabled();
    expect((await state(request)).revision).toBe(before.revision);
    const b = fixture();
    b.tasks = [];
    expect(() => shiftPeopleSchedule(b, [{ personId: 'a', days: 1 }])).toThrow('없어요');
    const far = fixture();
    far.startDate = '2100-12-30';
    far.tasks = far.tasks.slice(1, 2).map(t => ({ ...t, duration: 1 }));
    expect(() => shiftPeopleSchedule(far, [{ personId: 'a', days: 3 }])).toThrow('2100');
  },
);

test(
  '모바일 한 창에서 두 기능 전환과 날짜 칸 진입, 가로 넘침 없음',
  { tag: '@scenario-C126' },
  async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/workspace/schedule-test');
    await expect(page.getByRole('button', { name: '담당자 일정 조정' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await open(page);
    await page.getByLabel('비워둘 시작일').fill('2026-09-14');
    await page.getByLabel('비워둘 종료일').fill('2026-09-16');
    await page.screenshot({ path: info.outputPath('reserve-mobile.png') });
    await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
    await expect(page.getByRole('button', { name: '전체 미루기 적용' })).toBeVisible();
    const box = (await page.getByRole('dialog').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await page.keyboard.press('Escape');
    await page.locator('.vacation-day[data-date="2026-09-14"]').click();
    await expect(page.getByRole('button', { name: '이 날짜 비워 두기' })).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: '휴가에 맞춰 일정 자동 조정' })).toBeChecked();
  },
);

for (const mode of ['reserve', 'shift'])
  test(`조정 중 다른 사람 저장은 덮어쓰지 않음 ${mode}`, { tag: '@scenario-C127' }, async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await open(page, mode);
    const other = await state(request);
    other.data.tasks[0].title = '다른 사람 수정';
    await write(request, other.data);
    await page
      .getByRole('button', { name: mode === 'reserve' ? '비워 두기 저장' : '전체 미루기 적용', exact: true })
      .click();
    await expect(page.getByRole('alert')).toContainText('다른 사람이');
    expect((await state(request)).data.tasks[0].title).toBe('다른 사람 수정');
  });

test(
  '실제 막대를 비워 둔 날짜에 놓으면 취소하고 다른 담당자는 그 날짜에 배정 가능',
  { tag: '@scenario-C128' },
  async ({ page, request }) => {
    const before = await write(request, withReservedTimes(shared(), [buffer]));
    await page.goto('/workspace/schedule-test');
    const bar = row(page, 'a-work').locator('.task-bar[data-people="a"]').first();
    await bar.scrollIntoViewIfNeeded();
    const box = (await bar.boundingBox())!,
      x = box.x + 12,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 84, y, { steps: 12 });
    await expect(page.locator('.drag-instruction')).toContainText('비워 둔');
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    expect((await state(request)).revision).toBe(before.revision);
    await selectRange(page, 'pending', '2026-09-09', '2026-09-11');
    await page.getByRole('checkbox', { name: '최지우', exact: true }).check();
    await expect(page.getByRole('checkbox', { name: '김하늘', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: '이 구간에 배정' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).schedule.pending.personDates!.c).toEqual(['2026-09-09', '2026-09-10', '2026-09-11']);
  },
);

test('비워 두기 JSON 복원·담당자 제거·새 워크스페이스 분리', { tag: '@scenario-C129' }, async ({ page, request }) => {
  const before = await write(request, withReservedTimes(shared(), [buffer]));
  const create = await createOwnedWorkspace(request, '분리 확인');
  expect(create.data.reservedTimes ?? []).toEqual([]);
  await page.goto('/workspace/schedule-test');
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
  page.once('dialog', d => d.accept());
  await page.locator('input[type="file"]').setInputFiles({
    name: 'reserved.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(before.data)),
  });
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect((await state(request)).data.reservedTimes).toEqual([buffer]);
  await page.getByRole('button', { name: '담당자 관리', exact: true }).click();
  await page.getByRole('button', { name: '김하늘 삭제', exact: true }).click();
  await expect(page.getByText('비워 두기 설정 1개도 삭제됩니다.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '제거 적용', exact: true }).click();
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const saved = await state(request);
  expect(saved.data.reservedTimes).toEqual([]);
  assertSchedule(saved.data, saved.schedule);
});

test('전체 미루기 연결 실패 후 입력 보존, 재시도 한 번 저장', { tag: '@scenario-C130' }, async ({ page, request }) => {
  const before = await state(request);
  await page.goto('/workspace/schedule-test');
  await open(page, 'shift');
  await selectAdjustmentPeople(page, ['c']);
  await page.getByLabel('미룰 업무일 수').fill('4');
  await page.route('**/api/state?workspace=schedule-test', r =>
    r.request().method() === 'PUT' ? r.abort() : r.continue(),
  );
  await page.getByRole('button', { name: '전체 미루기 적용' }).click();
  await expect(page.getByRole('alert')).toContainText('저장 결과');
  await expect(page.getByLabel('미룰 업무일 수')).toHaveValue('4');
  expect((await state(request)).revision).toBe(before.revision);
  await page.unroute('**/api/state?workspace=schedule-test');
  await page.getByRole('button', { name: '전체 미루기 적용' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const saved = await state(request);
  expect(saved.revision).toBe(before.revision + 1);
  assertOthersUnchanged(before.data, saved.data, ['c']);
});
