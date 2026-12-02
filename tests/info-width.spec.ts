import { createOwnedWorkspace } from './productHelpers';
import { expect, test, type Page } from './scheduleFixtures';
import { fixture, row, state, write } from './rangeTestHelpers';

const separator = (page: Page) => page.getByRole('separator', { name: '업무 영역 너비 조절' });
async function resize(page: Page, width: number, release = true) {
  const handle = separator(page),
    box = (await handle.boundingBox())!;
  const current = Number(await handle.getAttribute('aria-valuenow'));
  const x = box.x + box.width / 2,
    y = box.y + 28;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + width - current, y, { steps: 12 });
  if (release) await page.mouse.up();
}

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-14T12:00:00'));
  await page.goto('/workspace/schedule-test');
  await separator(page).waitFor();
});

test(
  '경계 드래그로 열을 순서대로 간소화하고 넓히면 모두 복원',
  { tag: '@scenario-C072' },
  async ({ page, request }, info) => {
    const before = await state(request);
    for (const [width, layout] of [
      [480, 'compact'],
      [360, 'brief'],
      [260, 'avatars'],
      [200, 'minimal'],
      [700, 'full'],
    ] as const) {
      await resize(page, width);
      await expect(separator(page)).toHaveAttribute('aria-valuenow', String(width));
      await expect(page.locator('.planner-shell')).toHaveAttribute('data-info-layout', layout);
      await expect(row(page).locator('.task-progress')).toBeVisible();
      await expect(row(page).locator('.task-details-button')).toBeVisible();
      const header = page.locator('.task-header'),
        task = row(page, 'a-work');
      await expect(task.locator('.task-dates')).toBeVisible({ visible: width >= 540 });
      await expect(task.locator('.task-duration')).toBeVisible({ visible: width >= 420 });
      await expect(task.locator('.task-people')).toBeVisible();
      if (width < 320) await expect(task.locator('.task-people .avatar').first()).toBeVisible();
      const infoBox = (await task.locator('.task-info').boundingBox())!;
      const trackBox = (await task.locator('.task-track').boundingBox())!;
      expect(infoBox.width).toBe(width);
      expect(trackBox.x).toBeCloseTo(infoBox.x + width, 0);
      expect((await header.boundingBox())!.width).toBe(width);
      if (width === 200 || width === 700) await page.screenshot({ path: info.outputPath(`info-width-${width}.png`) });
    }
    expect(await state(request)).toEqual(before);
    await row(page, 'a-work').locator('.task-assignment-button').click();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
);

test(
  '드래그 미리보기·Esc·포인터 취소·창 전환은 원래 너비와 편집 잠금 복구',
  { tag: '@scenario-C073' },
  async ({ page, request }) => {
    const before = await state(request);
    await resize(page, 420);
    for (const cancel of ['Escape', 'pointercancel', 'blur']) {
      await resize(page, 230, false);
      await expect(separator(page)).toHaveAttribute('aria-valuenow', '230');
      await expect(page.locator('.planner-header')).toHaveAttribute('inert');
      if (cancel === 'Escape') await page.keyboard.press('Escape');
      else if (cancel === 'pointercancel') await separator(page).dispatchEvent('pointercancel');
      else await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await page.mouse.up();
      await expect(separator(page)).toHaveAttribute('aria-valuenow', '420');
      await expect(page.locator('.planner-header')).not.toHaveAttribute('inert');
    }
    expect(await state(request)).toEqual(before);
    await page.getByRole('button', { name: '업무 추가', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
);

test(
  '너비는 개인 보기로 저장하고 새로고침·워크스페이스 전환 후 복원',
  { tag: '@scenario-C074' },
  async ({ page, request }) => {
    const before = await state(request);
    const created = await createOwnedWorkspace(request, '너비 분리');
    // Creating the second account must not replace the browser's current owner.
    // The schedule fixture selects the matching owner cookie on navigation.
    expect((await (await page.request.get('/api/session')).json()).user.id).toBe('owner');
    await resize(page, 360);
    await page.reload();
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '360');
    await page.goto(`/workspace/${created.workspaceId}`);
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '582');
    await resize(page, 680);
    await page.goto('/workspace/schedule-test');
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '360');
    expect(await state(request)).toEqual(before);
    expect((await request.get(`/api/state?workspace=${created.workspaceId}`).then(r => r.json())).revision).toBe(1);
  },
);

test(
  '방향키·최소최대·기본 너비 복원과 화면 축소 시 타임라인 공간 확보',
  { tag: '@scenario-C075' },
  async ({ page }) => {
    await separator(page).focus();
    await page.keyboard.press('Home');
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '180');
    await page.keyboard.press('ArrowRight');
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '196');
    await page.keyboard.press('End');
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '960');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '294');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '960');
    await separator(page).dblclick();
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '582');
    await resize(page, 320);
    await separator(page).press('Enter');
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '582');
  },
);

test(
  '가로 스크롤은 유지되고 축소 후 실제 일정 드래그·진행률 편집도 정상',
  { tag: '@scenario-C076' },
  async ({ page, request }) => {
    await page.locator('.timeline').evaluate(e => (e.scrollLeft = 260));
    await resize(page, 300);
    expect(await page.locator('.timeline').evaluate(e => e.scrollLeft)).toBe(260);
    await page.locator('.timeline').evaluate(e => (e.scrollLeft = 0));
    const before = await state(request),
      bar = row(page, 'a-work').locator('.task-bar').first(),
      box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + 12, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 54, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).toHaveCount(0);
    await expect.poll(async () => (await state(request)).revision).toBe(before.revision + 1);
    await expect(row(page, 'a-work')).toHaveAttribute('data-start', '2026-09-08');
    await row(page, 'a-work').locator('.task-progress').click();
    await page.getByLabel('진행률 (%)', { exact: true }).fill('40');
    await page.getByRole('button', { name: '진행률 저장' }).click();
    await expect(row(page, 'a-work').locator('.task-progress')).toHaveText('40%');
  },
);

test(
  '모바일과 좁은 화면에서도 경계 조절·진행률·업무 편집 접근 가능',
  { tag: '@scenario-C077' },
  async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // WebKit can acknowledge the viewport before React handles the resize event.
    // Measure the drag handle only after the responsive width has been applied.
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '200');
    await resize(page, 230);
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '230');
    await resize(page, 200);
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '200');
    await expect(row(page).locator('.task-assignment-button')).toBeVisible();
    await expect(row(page).locator('.task-assignment-button .unassigned-label')).toBeVisible();
    await expect(row(page, 'a-work').locator('.task-assignment-button .avatar').first()).toBeVisible();
    await row(page).locator('.task-assignment-button').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await row(page).locator('.task-details-button').click();
    await expect(page.getByRole('dialog', { name: '업무 수정' })).toBeVisible();
    await page.keyboard.press('Escape');
    await row(page).locator('.task-progress').click();
    await expect(page.getByRole('dialog', { name: '진행률 수정' })).toBeVisible();
    await page.keyboard.press('Escape');
    await resize(page, 280);
    await expect(row(page).locator('.task-assignment-button')).toBeVisible();
    await page.setViewportSize({ width: 320, height: 844 });
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '224');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.screenshot({ path: info.outputPath('info-width-mobile.png') });
  },
);
