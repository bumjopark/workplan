import { test, expect } from './scheduleFixtures';
import { fixture, state, write } from './rangeTestHelpers';
import { dragHeader } from './productHelpers';
import { assertSchedule, assertOthersUnchanged } from './scheduleInvariants';
import { calculateSchedule, prepareEdit } from '../src/scheduling';

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.goto('/workspace/schedule-test');
  await page.locator('.timeline').waitFor();
});
for (const reverse of [false, true])
  test(
    `휴가 정·역방향 드래그, 미리보기 중 저장 없음, 개인 일정만 변경 ${reverse}`,
    { tag: '@scenario-C157' },
    async ({ page, request }, info) => {
      const before = await state(request);
      await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
      await page.getByLabel('드래그 휴가 이름').fill('가족 여행');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await dragHeader(page, reverse ? '2026-09-11' : '2026-09-09', reverse ? '2026-09-09' : '2026-09-11', false);
      await expect(page.locator('.vacation-chip')).toHaveCount(3);
      expect((await state(request)).revision).toBe(before.revision);
      await expect(page.getByRole('button', { name: '휴가 확정' })).toHaveCount(0);
      await page.mouse.up();
      await expect(page.getByRole('button', { name: '휴가 확정' })).toBeEnabled();
      await page.getByRole('button', { name: /변경되는 업무.*보기/ }).click();
      await expect(page.getByRole('region', { name: '변경되는 업무 목록' })).toContainText('김하늘 기존 업무');
      await page.getByLabel('변경 목록 닫기').click();
      await page.screenshot({ path: info.outputPath('vacation-drag-preview.png') });
      await page.getByRole('button', { name: '휴가 확정' }).click();
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
      const saved = await state(request);
      expect(saved.data.leaves).toHaveLength(1);
      expect(saved.data.leaves[0]).toMatchObject({
        personId: 'a',
        start: '2026-09-09',
        end: '2026-09-11',
        label: '가족 여행',
      });
      assertSchedule(saved.data, saved.schedule);
      assertOthersUnchanged(before.data, saved.data, ['a']);
      await page.getByLabel('내 변경 되돌리기').click();
      await expect.poll(async () => (await state(request)).data.leaves.length).toBe(0);
      expect((await state(request)).schedule).toEqual(before.schedule);
    },
  );

test(
  '기존 휴가를 선택해 날짜 드래그로 수정하고 구간 해제로 삭제',
  { tag: '@scenario-C158' },
  async ({ page, request }) => {
    const b = fixture(),
      withLeave = prepareEdit(b, {
        ...b,
        leaves: [{ id: 'l', personId: 'a', label: '교육', start: '2026-09-09', end: '2026-09-11' }],
      });
    await write(request, withLeave);
    await page.reload();
    await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
    await page.getByLabel('기존 휴가 선택').selectOption('l');
    await expect(page.getByLabel('드래그 휴가 이름')).toHaveValue('교육');
    await dragHeader(page, '2026-09-14', '2026-09-15');
    await page.getByRole('button', { name: '휴가 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    expect((await state(request)).data.leaves[0].start).toBe('2026-09-14');
    await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
    await page.getByLabel('기존 휴가 선택').selectOption('l');
    await page.getByRole('button', { name: '구간 해제' }).click();
    await page.getByRole('button', { name: '휴가 해제 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.leaves).toHaveLength(0);
    expect(saved.schedule).toEqual(calculateSchedule(b));
  },
);

test(
  '휴무일만 선택하면 저장 불가, 휴무 포함 구간·비워두기와 독립적으로 휴가 등록',
  { tag: '@scenario-C159' },
  async ({ page, request }) => {
    const b = fixture();
    b.holidays = [{ date: '2026-09-10', name: '회사 휴무' }];
    b.reservedTimes = [{ id: 'r', personId: 'a', start: '2026-09-09', end: '2026-09-11', label: '여유' }];
    const before = await write(request, b);
    await page.reload();
    await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
    await page.locator('.days button[data-date="2026-09-10"]').press('Enter');
    await expect(page.getByRole('alert')).toContainText('업무일이 없어요');
    await expect(page.getByRole('button', { name: '휴가 확정' })).toBeDisabled();
    await dragHeader(page, '2026-09-09', '2026-09-11');
    await page.getByRole('button', { name: '휴가 확정' }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.reservedTimes).toEqual(before.data.reservedTimes);
    expect(saved.data.leaves).toHaveLength(1);
    assertSchedule(saved.data, saved.schedule);
    await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
    await dragHeader(page, '2026-09-11', '2026-09-14');
    await expect(page.getByRole('alert')).toContainText('이미 등록한 휴가');
    await expect(page.getByRole('button', { name: '휴가 확정' })).toBeDisabled();
  },
);

test(
  '휴가 날짜 직접 입력은 배경을 가리지 않고 드래그 선택을 이어받음',
  { tag: '@scenario-C160' },
  async ({ page, request }) => {
    const before = await state(request);
    await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
    await page.getByLabel('타임라인 조정 담당자').selectOption('b');
    await page.getByLabel('드래그 휴가 이름').fill('교육');
    await dragHeader(page, '2026-09-08', '2026-09-09');
    await page.getByRole('button', { name: '날짜로 입력' }).click();
    const dialog = page.getByRole('dialog', { name: '휴가 등록' });
    await expect(dialog).toHaveAttribute('aria-modal', 'false');
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
    await expect(dialog.getByLabel('담당자')).toHaveValue('b');
    await expect(dialog.getByLabel('시작일')).toHaveValue('2026-09-08');
    await expect(dialog.getByLabel('휴가 이름')).toHaveValue('교육');
    const bars = () => page.locator('.task-bar').evaluateAll(elements => elements.map(el => el.getAttribute('style')));
    const datesBeforeTyping = await bars();
    for (const label of ['출', '출장', '출장 일정']) {
      await dialog.getByLabel('휴가 이름').fill(label);
      await expect(dialog.getByLabel('휴가 이름')).toHaveValue(label);
      expect(await bars()).toEqual(datesBeforeTyping);
    }
    await dialog.getByLabel('종료일').fill('2026-09-10');
    await expect(page.locator('.vacation-chip')).toHaveCount(3);
    expect((await state(request)).revision).toBe(before.revision);
    await dialog.getByRole('button', { name: '휴가 저장' }).click();
    await expect(dialog).toHaveCount(0);
    expect((await state(request)).data.leaves[0].end).toBe('2026-09-10');
    expect((await state(request)).data.leaves[0].label).toBe('출장 일정');
  },
);

test(
  '휴가 도중 Escape·화면 밖 놓기는 저장 없이 원래 막대로 복귀',
  { tag: '@scenario-C161' },
  async ({ page, request }) => {
    const before = await state(request);
    await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
    await dragHeader(page, '2026-09-09', '2026-09-11', false);
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await expect(page.getByRole('button', { name: '휴가 확정' })).toHaveCount(0);
    await expect(page.locator('.vacation-chip')).toHaveCount(0);
    await dragHeader(page, '2026-09-09', '2026-09-11');
    await page.keyboard.press('Escape');
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    await expect(page.locator('.vacation-chip')).toHaveCount(0);
    expect((await state(request)).revision).toBe(before.revision);
  },
);

test('메인 휴가 칸에서 기존 연속 구간의 수정으로 바로 진입', { tag: '@scenario-C162' }, async ({ page, request }) => {
  const b = fixture();
  await write(
    request,
    prepareEdit(b, {
      ...b,
      leaves: [{ id: 'range', personId: 'b', start: '2026-09-08', end: '2026-09-10', label: '교육' }],
    }),
  );
  await page.reload();
  await page.locator('.vacation-day[data-date="2026-09-09"]').click();
  await page.getByRole('button', { name: '이도윤 2026-09-08~2026-09-10 휴가 구간 수정' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('기존 휴가 선택')).toHaveValue('range');
  await expect(page.getByLabel('타임라인 조정 담당자')).toHaveValue('b');
  await expect(page.getByLabel('드래그 휴가 이름')).toHaveValue('교육');
  await dragHeader(page, '2026-09-10', '2026-09-11');
  await page.getByRole('button', { name: '휴가 확정' }).click();
  await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
  expect((await state(request)).data.leaves).toEqual([
    { id: 'range', personId: 'b', start: '2026-09-10', end: '2026-09-11', label: '교육' },
  ]);
});
