import { createOwnedWorkspace } from './productHelpers';
import { expect, test } from './scheduleFixtures';
import { fixture, state, write, row } from './rangeTestHelpers';
import { daySpan } from '../src/timelineProjection';
import { timelineDays } from '../src/calendar';
import { withReservedTimes } from '../src/personSchedule';

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
});

test(
  '없는 워크스페이스는 내 공간으로 이동하고 서버 오류와 구분',
  { tag: '@scenario-C177' },
  async ({ page, request }) => {
    const before = await state(request);
    await createOwnedWorkspace(request, '내 공간');
    await page.goto('/workspace/missing');
    await expect(page.getByRole('alert')).toContainText('워크스페이스에 접근할 수 없어요.');
    await expect(page.getByRole('button', { name: '다시 연결' })).toHaveCount(0);
    await page.getByRole('button', { name: '내 공간으로 이동' }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.locator('.task-row')).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('workspace')).toBeNull();
    expect((await state(request)).revision).toBe(before.revision);
  },
);

test(
  '조건부 폴링은 304를 정상 처리하고 다음 저장과 이름 변경을 반영',
  { tag: '@scenario-C178' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await row(page, 'a-work').waitFor();
    // WebKit exposes a revalidated 304 as a cached 200; verify the conditional request and UI.
    const poll = page.waitForResponse(
      r =>
        r.url().includes('/api/state') &&
        Boolean(r.request().headers()['if-none-match']) &&
        [200, 304].includes(r.status()),
    );
    await poll;
    await expect(page.locator('.sync-status')).toHaveText('저장됨');
    const current = await state(request);
    current.data.name = '새 이름';
    current.data.tasks[1].title = '다른 편집자의 변경';
    await write(request, current.data);
    await expect(row(page, 'a-work')).toContainText('다른 편집자의 변경', { timeout: 10000 });
    await expect(page.getByLabel('워크스페이스: 새 이름', { exact: true })).toBeVisible();
  },
);

test('오늘 버튼 이후 줌 변경과 자정 갱신은 보고 있던 위치를 유지', { tag: '@scenario-C179' }, async ({ page }) => {
  await page.goto('/workspace/schedule-test');
  await row(page).waitFor();
  await page.getByRole('button', { name: '오늘', exact: true }).click();
  const timeline = page.locator('.timeline');
  await expect.poll(() => timeline.evaluate(e => e.scrollLeft)).toBe(236);
  await timeline.evaluate(e => (e.scrollLeft = 900));
  // The scale change keeps the left-edge date: weekday 21 (900 / 42) at 26px.
  await page.getByLabel('시간 눈금').selectOption('26');
  await expect.poll(() => timeline.evaluate(e => e.scrollLeft)).toBe(21 * 26);
  await page.waitForTimeout(250);
  expect(await timeline.evaluate(e => e.scrollLeft)).toBe(21 * 26);
  await page.clock.setFixedTime(new Date('2026-09-12T12:00:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(250);
  expect(await timeline.evaluate(e => e.scrollLeft)).toBe(21 * 26);
  await page.getByRole('button', { name: '오늘', exact: true }).click();
  await expect.poll(() => timeline.evaluate(e => e.scrollLeft)).toBe(0);
});

test(
  '1년 비워 두기로 중단 후 재개하는 100개 업무는 구간 하나씩 표시하고 주말 경계를 맞춤',
  { tag: '@scenario-C180' },
  async ({ page, request }, info) => {
    const b = fixture();
    b.allowOverlap = true;
    b.startDate = '2026-09-01';
    b.tasks = Array.from({ length: 100 }, (_, i) => ({
      ...b.tasks[1],
      id: `large-${i}`,
      duration: 6,
      earliestStart: '2026-09-01',
    }));
    b.reservedTimes = [{ id: 'r', personId: 'a', start: '2026-09-05', end: '2027-09-04', label: '여유' }];
    await write(request, b);
    await page.goto('/workspace/schedule-test');
    await expect(page.locator('.reserved-cell')).toHaveCount(100);
    const days = timelineDays('2026-09-01', '2026-09-11'),
      span = daySpan(days, b.reservedTimes![0].start, b.reservedTimes![0].end);
    const cell = page.locator('.reserved-cell').first();
    await expect(cell).toHaveAttribute('data-date', '2026-09-07');
    await expect(cell).toHaveAttribute('data-end', days.at(-1)!);
    expect(await cell.evaluate(e => parseFloat((e as HTMLElement).style.width))).toBe(span.count * 42 - 2);
    expect(daySpan(days, '2026-09-05', '2026-09-06').count).toBe(0);
    expect(daySpan(days, '2020-01-01', '2020-12-31').count).toBe(0);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('compact-reserved.png') });
  },
);

test(
  '막대 클릭은 이동 계산을 하지 않고 계산 실패 후에도 화면 잠금 해제',
  { tag: '@scenario-C181' },
  async ({ page, request }) => {
    const b = fixture();
    b.tasks[1].assigneeIds = ['a', 'b'];
    const before = await write(request, b);
    await page.goto('/workspace/schedule-test');
    await row(page, 'a-work').waitFor();
    await page.evaluate(() =>
      Object.defineProperty(crypto, 'randomUUID', {
        configurable: true,
        value: () => {
          (window as any).moveBuilds = ((window as any).moveBuilds ?? 0) + 1;
          throw new Error('이동 계산 실패 확인');
        },
      }),
    );
    const bar = row(page, 'a-work').locator('.task-bar[data-people="a"]').first();
    await bar.click();
    await expect(page.getByRole('dialog', { name: '일정 조정', exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as any).moveBuilds ?? 0)).toBe(0);
    await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect(page.getByRole('alert')).toContainText('이동 계산 실패 확인');
    await page.keyboard.press('Escape');
    const box = (await bar.boundingBox())!,
      x = box.x + 12,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 84, y, { steps: 12 });
    await expect(page.locator('.drag-instruction')).toContainText('이동 계산 실패 확인');
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    await expect(page.locator('.planner-header')).not.toHaveAttribute('inert');
    expect((await state(request)).revision).toBe(before.revision);
    await page.evaluate(() => {
      delete (crypto as any).randomUUID;
    });
    await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
    await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
);

test('긴 이모지 변경 설명이 중간에서 깨지지 않고 드래그 저장', { tag: '@scenario-C182' }, async ({ page, request }) => {
  const b = fixture();
  b.people[0].name = '가'.repeat(40);
  const prefix = `일정 이동 · ${b.people[0].name} · 2026-09-08 · `;
  b.tasks[1].title = 'x'.repeat(199 - prefix.length) + '😀끝';
  const before = await write(request, b);
  await page.goto('/workspace/schedule-test');
  const bar = row(page, 'a-work').locator('.task-bar').first();
  const box = (await bar.boundingBox())!,
    x = box.x + 12,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 42, y, { steps: 10 });
  const saved = page.waitForResponse(r => r.url().includes('/api/state') && r.request().method() === 'PUT');
  await page.mouse.up();
  expect((await saved).ok()).toBeTruthy();
  const after = await state(request);
  expect(after.revision).toBe(before.revision + 1);
  expect(after.history[0].description.endsWith('😀')).toBe(true);
  expect(Array.from(after.history[0].description)).toHaveLength(200);
});

test('비워 두기 메모만 수정하면 기존 배정 구조와 날짜를 유지', { tag: '@scenario-C183' }, async ({ page, request }) => {
  const b = withReservedTimes(fixture(), [
    { id: 'r', personId: 'a', start: '2026-09-14', end: '2026-09-16', label: '이전 메모' },
  ]);
  const before = await write(request, b);
  await page.goto('/workspace/schedule-test');
  await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
  await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
  await page.getByRole('button', { name: '2026-09-14 비워 두기 수정' }).click();
  await page.getByLabel('비워 두기 메모').fill('고객사 대기 😀');
  await page.getByRole('button', { name: '구간 수정', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const after = await state(request);
  expect(after.data.reservedTimes![0].label).toBe('고객사 대기 😀');
  expect(after.data.tasks).toEqual(before.data.tasks);
  expect(after.schedule).toEqual(before.schedule);
});

test('화면 렌더 오류 시 흰 화면 대신 다시 불러오기 안내', { tag: '@scenario-C184' }, async ({ page, request }) => {
  const current = await state(request);
  await page.route('**/api/state?workspace=schedule-test', route =>
    route.fulfill({ json: { ...current, data: { ...current.data, categories: null } } }),
  );
  await page.goto('/workspace/schedule-test');
  await expect(page.getByRole('button', { name: '다시 불러오기', exact: true })).toBeVisible();
  await page.unroute('**/api/state?workspace=schedule-test');
  await page.getByRole('button', { name: '다시 불러오기', exact: true }).click();
  await expect(page.locator('.task-row')).toHaveCount(current.data.tasks.length);
});

test(
  '휴무일 중간 삭제는 뒤 입력 요소를 유지하고 저장 중 백업 입력을 막음',
  { tag: '@scenario-C185' },
  async ({ page, request }) => {
    const b = fixture();
    b.holidays = ['07', '08', '09'].map(d => ({ date: '2026-09-' + d, name: d }));
    await write(request, b);
    await page.goto('/workspace/schedule-test');
    await page.getByRole('button', { name: '일정표 메뉴' }).click();
    await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
    await page.getByLabel('휴무일 3 이름').evaluate(e => ((window as any).lastHolidayInput = e));
    await page.getByRole('button', { name: '휴무일 삭제', exact: true }).nth(1).click();
    expect(await page.getByLabel('휴무일 2 이름').evaluate(e => e === (window as any).lastHolidayInput)).toBe(true);
    let release!: () => void;
    await page.route('**/api/state?workspace=schedule-test', async route => {
      if (route.request().method() === 'PUT') await new Promise<void>(resolve => (release = resolve));
      await route.continue();
    });
    await page.getByRole('button', { name: '설정 저장', exact: true }).click();
    await expect(page.locator('input[type=file]')).toBeDisabled();
    release();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).data.holidays).toHaveLength(2);
  },
);

test(
  '저장 중에는 업무 입력을 잠가 응답 뒤 추가 입력이 사라지지 않음',
  { tag: '@scenario-C331' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await page.getByRole('button', { name: '업무 추가', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('업무명').fill('저장 버튼을 누른 업무명');
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    await page.route('**/api/state?workspace=schedule-test', async route => {
      if (route.request().method() === 'PUT') await held;
      await route.continue();
    });
    await dialog.getByRole('button', { name: '업무 추가', exact: true }).click();
    await expect(dialog.getByRole('button', { name: '저장 중…', exact: true })).toBeVisible();
    for (const label of [/^업무명/, /^업무 코드$/, /^메모$/]) await expect(dialog.getByLabel(label)).not.toBeEditable();
    for (const name of ['카테고리', '업무 유형'])
      await expect(dialog.getByRole('combobox', { name, exact: true })).toBeDisabled();
    release();
    await expect(dialog).not.toBeVisible();
    expect((await state(request)).data.tasks.at(-1)!.title).toBe('저장 버튼을 누른 업무명');
  },
);
