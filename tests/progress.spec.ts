import { createOwnedWorkspace } from './productHelpers';
import { expect, test, type Page } from './scheduleFixtures';
import { fixture, state, write, row, selectRange, assignPeople } from './rangeTestHelpers';
import { createMovePlan, editIndependentAssignments, prepareEdit } from '../src/scheduling';

const progressButton = (page: Page, id = 'a-work') => row(page, id).locator('.task-progress');
async function setProgress(page: Page, value: string, id = 'a-work') {
  await progressButton(page, id).click();
  await page.getByLabel('진행률 (%)', { exact: true }).fill(value);
  await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-14T12:00:00'));
  await page.goto('/workspace/schedule-test');
  await progressButton(page).waitFor();
});

test(
  '일정 옆에서 직접 입력하고 새로고침·내 변경 되돌리기, 날짜와 배정은 유지',
  { tag: '@scenario-C163' },
  async ({ page, request }, info) => {
    const before = await state(request);
    await expect(page.locator('.task-progress-heading')).toHaveText('진행률');
    await expect(progressButton(page)).toHaveText('0%');
    expect((await state(request)).revision).toBe(before.revision);
    await progressButton(page).click();
    await expect(page.getByRole('dialog')).toHaveAccessibleName('진행률 수정');
    const input = page.getByLabel('진행률 (%)', { exact: true });
    await expect(input).toBeFocused();
    await input.fill('37');
    await input.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(progressButton(page)).toHaveText('37%');
    const after = await state(request);
    expect(after.schedule).toEqual(before.schedule);
    expect(after.data.tasks).toEqual(
      before.data.tasks.map((t: any) => (t.id === 'a-work' ? { ...t, progress: 37 } : t)),
    );
    expect(after.history[0].description).toContain('진행률 0% → 37%');
    await page.getByLabel('내 변경 되돌리기').click();
    await expect(progressButton(page)).toHaveText('0%');
    expect((await state(request)).data).toEqual(before.data);
    await setProgress(page, '62');
    await page.reload();
    await expect(progressButton(page)).toHaveText('62%');
    await page.screenshot({ path: info.outputPath('progress-desktop.png') });
  },
);

test(
  '0과 100 경계값·빠른 선택·동일 값 저장·취소·Esc는 불필요한 저장 없음',
  { tag: '@scenario-C164' },
  async ({ page, request }) => {
    let before = await state(request);
    await progressButton(page).click();
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await state(request)).revision).toBe(before.revision);
    await progressButton(page).click();
    await page.getByRole('button', { name: '100%', exact: true }).click();
    await expect(page.getByLabel('진행률 (%)', { exact: true })).toHaveValue('100');
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(progressButton(page)).toHaveClass(/is-complete/);
    await setProgress(page, '0');
    await expect(progressButton(page)).not.toHaveClass(/is-complete/);
    before = await state(request);
    for (const cancel of ['button', 'escape']) {
      await progressButton(page).click();
      await page.getByLabel('진행률 (%)', { exact: true }).fill('75');
      if (cancel === 'button') await page.getByRole('button', { name: '취소', exact: true }).click();
      else await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(progressButton(page)).toBeFocused();
      expect((await state(request)).revision).toBe(before.revision);
    }
  },
);

test('빈 값·음수·100 초과·소수 입력을 막고 입력한 초안 보존', { tag: '@scenario-C165' }, async ({ page, request }) => {
  const before = await state(request);
  await progressButton(page).click();
  for (const value of ['', '-1', '101', '37.5']) {
    await page.getByLabel('진행률 (%)', { exact: true }).fill(value);
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('0~100 사이의 정수');
    await expect(page.getByLabel('진행률 (%)', { exact: true })).toHaveValue(value);
    expect((await state(request)).revision).toBe(before.revision);
  }
  await page.getByLabel('진행률 (%)', { exact: true }).fill('99');
  await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
  await expect(progressButton(page)).toHaveText('99%');
});

test(
  '미배정 업무의 진행률은 배정·개별 이동·배정 해제·업무명 수정 후에도 유지',
  { tag: '@scenario-C166' },
  async ({ page, request }) => {
    await setProgress(page, '25', 'pending');
    await selectRange(page, 'pending', '2026-09-09', '2026-09-10');
    await assignPeople(page, ['김하늘']);
    await expect(progressButton(page, 'pending')).toHaveText('25%');
    await row(page, 'pending').locator('.task-bar').first().click();
    await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect.poll(async () => (await state(request)).data.tasks[0].duration).toBe(3);
    await page.keyboard.press('Escape');
    const bar = row(page, 'pending').locator('.task-bar').first();
    const box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 52, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).toHaveCount(0);
    await expect(progressButton(page, 'pending')).toHaveText('25%');
    await row(page, 'pending').locator('.task-bar').first().click();
    await page.getByRole('button', { name: '배정 해제', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row(page, 'pending')).toHaveAttribute('data-start', '');
    await row(page, 'pending').locator('.task-details-button').click();
    await page.getByLabel('업무명').fill('이름을 바꿔도 진행률 유지');
    await page.getByRole('button', { name: '변경 사항 저장' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.tasks[0].progress).toBe(25);
    expect(saved.data.tasks[0].assigneeIds).toEqual([]);
  },
);

test(
  '개별·분할 배정과 휴가·휴무·비워두기를 보존하고 담당자별 행에서 같은 진행률 표시',
  { tag: '@scenario-C167' },
  async ({ page, request }) => {
    let board = fixture();
    board.holidays = [{ date: '2026-09-09', name: '휴무' }];
    board.leaves = [{ id: 'l', personId: 'b', start: '2026-09-10', end: '2026-09-10', label: '연차' }];
    board.reservedTimes = [{ id: 'r', personId: 'a', start: '2026-09-14', end: '2026-09-15', label: '여유' }];
    board = editIndependentAssignments(board, 'a-work', [
      { personId: 'a', days: 10, date: '2026-09-07' },
      { personId: 'b', days: 3, date: '2026-09-07' },
    ]);
    board = createMovePlan(board, 'a-work', ['a'])('2026-09-11');
    const before = await write(request, board);
    await page.reload();
    await setProgress(page, '75');
    const after = await state(request);
    expect(after.schedule).toEqual(before.schedule);
    expect(after.data).toEqual({
      ...before.data,
      tasks: before.data.tasks.map((t: any) => (t.id === 'a-work' ? { ...t, progress: 75 } : t)),
    });
    await page.getByLabel('업무 그룹').selectOption('people');
    const rows = page.locator('.task-row[data-task-id="a-work"] .task-progress');
    await expect(rows).toHaveCount(2);
    await expect(rows).toHaveText(['75%', '75%']);
    await rows.nth(1).click();
    await page.getByLabel('진행률 (%)', { exact: true }).fill('50');
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(rows).toHaveText(['50%', '50%']);
    expect((await state(request)).schedule).toEqual(before.schedule);
  },
);

test(
  '다른 필드와 동시 편집하면 진행률 초안에 보존하고 최신 일정에 안전하게 재적용',
  { tag: '@scenario-C168' },
  async ({ page, request }) => {
    await progressButton(page).click();
    await page.getByLabel('진행률 (%)', { exact: true }).fill('37');
    const other = (await state(request)).data;
    other.tasks[1].notes = '동료가 남긴 메모';
    await write(request, prepareEdit(other, { ...other, holidays: [{ date: '2026-09-08', name: '동료 휴무' }] }));
    const latest = await state(request);
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
    await expect(page.getByLabel('보관된 초안 내용')).toContainText('진행률: 37%');
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await page.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.tasks[1].progress).toBe(37);
    expect(saved.data.tasks[1].notes).toBe('동료가 남긴 메모');
    expect(saved.schedule).toEqual(latest.schedule);
  },
);

test('같은 업무 진행률 동시 수정은 상대방 값을 덮어쓰지 않음', { tag: '@scenario-C169' }, async ({ page, request }) => {
  await progressButton(page).click();
  await page.getByLabel('진행률 (%)', { exact: true }).fill('37');
  const other = (await state(request)).data;
  other.tasks[1].progress = 80;
  await write(request, other);
  await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
  await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
  await expect(page.getByRole('dialog')).toContainText('진행률 항목에 다른 사람의 변경이 있어요');
  await expect(page.getByRole('button', { name: '초안 적용', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('보관된 초안 내용')).toContainText('진행률: 37%');
  expect((await state(request)).data.tasks[1].progress).toBe(80);
});

test(
  '저장 실패 후 입력 유지, 저장 중 중복 요청·입력·닫기 방지',
  { tag: '@scenario-C170' },
  async ({ page, request }) => {
    let failed = false,
      release!: () => void;
    await page.route('**/api/state?workspace=schedule-test', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      if (!failed) {
        failed = true;
        return route.abort();
      }
      await new Promise<void>(resolve => (release = resolve));
      await route.continue();
    });
    await progressButton(page).click();
    await page.getByLabel('진행률 (%)', { exact: true }).fill('65');
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('저장 결과');
    await expect(page.getByLabel('진행률 (%)', { exact: true })).toHaveValue('65');
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(page.getByLabel('진행률 (%)', { exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '100%', exact: true })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '진행률 수정' })).toBeVisible();
    release();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(progressButton(page)).toHaveText('65%');
    expect((await state(request)).data.tasks[1].progress).toBe(65);
  },
);

test(
  'CSV·JSON 백업에 진행률 포함, 이전 백업 복원·되돌리기 호환',
  { tag: '@scenario-C171' },
  async ({ page, request }) => {
    const original = (await state(request)).data;
    await setProgress(page, '47');
    const download = async (name: RegExp) => {
      await page.getByRole('button', { name: '내보내기', exact: true }).click();
      const waiting = page.waitForEvent('download');
      await page.getByRole('button', { name }).click();
      const stream = await (await waiting).createReadStream();
      let content = '';
      for await (const chunk of stream!) content += chunk.toString();
      return content;
    };
    const csv = await download(/일정 CSV 다운로드/);
    expect(csv).toContain('"진행률(%)"');
    expect(csv).toContain('"47"');
    const exported = JSON.parse(await download(/전체 데이터 백업/));
    expect(exported.tasks[1].progress).toBe(47);
    await page.getByRole('button', { name: '일정표 메뉴' }).click();
    await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('input[type=file]').setInputFiles({
      name: 'legacy.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(original)),
    });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(progressButton(page)).toHaveText('0%');
    await page.getByLabel('내 변경 되돌리기').click();
    await expect(progressButton(page)).toHaveText('47%');
  },
);

test(
  '워크스페이스별 진행률 저장은 원본 공간에 영향을 주지 않음',
  { tag: '@scenario-C172' },
  async ({ page, request }) => {
    const before = await state(request);
    const created = await createOwnedWorkspace(request, '진행률 독립 공간');
    expect(
      (
        await request.put(`/api/state?workspace=${created.workspaceId}`, {
          data: { revision: created.revision, data: { ...before.data, name: '진행률 독립 공간' } },
        })
      ).ok(),
    ).toBeTruthy();
    await page.goto(`/workspace/${created.workspaceId}`);
    await setProgress(page, '80');
    expect(await state(request)).toEqual(before);
    const other = await request.get(`/api/state?workspace=${created.workspaceId}`).then(r => r.json());
    expect(other.data.tasks[1].progress).toBe(80);
  },
);

for (const width of [320, 390, 768])
  test(
    `너비 ${width}px에서 진행률 열·입력창 표시와 화면 안 배치`,
    { tag: '@scenario-C173' },
    async ({ page }, info) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator('.task-progress-heading')).toBeVisible();
      await expect(progressButton(page)).toBeVisible();
      await progressButton(page).click();
      await page.getByRole('button', { name: '75%', exact: true }).click();
      const box = (await page.getByRole('dialog', { name: '진행률 수정' }).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
      await page.screenshot({ path: info.outputPath(`progress-${width}.png`) });
      await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
      await expect(progressButton(page)).toHaveText('75%');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(errors).toEqual([]);
    },
  );
