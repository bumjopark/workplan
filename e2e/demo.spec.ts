import { snapshot } from '../tests/coreBrowserAudit';
import { expect, test, type Page } from '@playwright/test';
import { addDays } from '../src/types';
import { calculateSchedule } from '../src/scheduling';

async function openDemo(page: Page, skip = true) {
  await page.goto('/demo');
  await expect(page.locator('.task-row')).toHaveCount(11);
  if (skip) await page.getByRole('button', { name: '튜토리얼 건너뛰기' }).click();
}
async function addTask(page: Page, title: string) {
  await page.getByRole('button', { name: '업무 추가', exact: true }).click();
  await page.getByRole('dialog').getByLabel('업무명').fill(title);
  await page.getByRole('dialog').getByRole('button', { name: '업무 추가', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
async function moveRow(page: Page, name: string, key = 'ArrowDown') {
  const handle = page.getByRole('button', { name, exact: true });
  await handle.focus();
  await handle.press('Space');
  await handle.press(key);
  await handle.press('Enter');
}

test('체험판은 추석을 건너뛰고 공휴일 설정과 폰트를 정상 표시한다', { tag: '@scenario-C210' }, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-23T12:00:00+09:00'));
  const blockedFonts: string[] = [];
  page.on('console', message => {
    if (
      message.type() === 'error' &&
      message.text().includes('Content Security Policy') &&
      message.text().includes('font')
    )
      blockedFonts.push(message.text());
  });
  await openDemo(page);
  await expect(page.locator('.task-row[data-task-id="demo-1"]')).toHaveAttribute('data-end', '2026-09-29');
  await page.getByRole('button', { name: '일정표 메뉴' }).click();
  await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '프로젝트 설정' });
  await expect(settings.getByText(/한국 공휴일 자료는 2026–2028년까지/)).toBeVisible();
  await expect(settings.getByText('한국 공휴일 2026–2028 적용 완료')).toBeVisible();
  await expect(settings.getByLabel('휴무일 16 날짜')).toHaveValue('2026-09-24');
  expect(blockedFonts).toEqual([]);
});

test(
  '기존 일정표에 한국 공휴일을 추가할 때 회사 휴무를 보존하고 일정을 다시 계산한다',
  { tag: '@scenario-C211' },
  async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-09-23T12:00:00+09:00'));
    await openDemo(page);
    const previous = await snapshot(page);
    await page.getByRole('button', { name: '일정표 메뉴' }).click();
    await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('input[type=file]').setInputFiles({
      name: 'old.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...previous, holidays: [{ date: '2026-09-24', name: '회사 창립일' }] })),
    });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.task-row[data-task-id="demo-1"]')).toHaveAttribute('data-end', '2026-09-28');
    await page.getByRole('button', { name: '일정표 메뉴' }).click();
    await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '프로젝트 설정' });
    await settings.getByRole('button', { name: /한국 공휴일 2026–2028 적용/ }).click();
    await settings.getByRole('button', { name: '설정 저장' }).click();
    await expect(page.locator('.task-row[data-task-id="demo-1"]')).toHaveAttribute('data-end', '2026-09-29');
    const saved = await snapshot(page);
    expect(saved.holidays.filter((holiday: { date: string }) => holiday.date === '2026-09-24')).toEqual([
      { date: '2026-09-24', name: '회사 창립일' },
    ]);
    expect(saved.holidays.find((holiday: { date: string }) => holiday.date === '2026-09-25')?.name).toBe('추석');
    expect(saved.holidays).toContainEqual({ date: '2028-10-03', name: '추석·개천절' });
  },
);

test(
  '로그인 화면에서 개인 체험: 방문자·탭 간 격리, 새로고침·재방문 초기화, API 요청 없음',
  { tag: '@scenario-C212' },
  async ({ page, browser }) => {
    await page.goto('/');
    await page.getByRole('link', { name: '예시 일정표 체험하기' }).click();
    await expect(page.locator('.demo-context')).toContainText('나만의 임시 체험');
    await page.getByRole('button', { name: '튜토리얼 건너뛰기' }).click();
    const apiRequests: string[] = [];
    page.on('request', r => {
      if (r.url().includes('/api/')) apiRequests.push(r.url());
    });
    const visitor = await browser.newContext();
    const other = await visitor.newPage();
    const sibling = await page.context().newPage();
    try {
      await openDemo(other);
      await openDemo(sibling);
      await addTask(page, '이 탭에서만 만든 업무');
      await expect(page.locator('.task-row')).toHaveCount(12);
      await page.waitForTimeout(3300);
      await expect(other.locator('.task-row')).toHaveCount(11);
      await expect(sibling.locator('.task-row')).toHaveCount(11);
      await page.getByLabel('업무 그룹').selectOption('people');
      await page.reload();
      await expect(page.locator('.task-row')).toHaveCount(11);
      await expect(page.getByLabel('업무 그룹')).toHaveValue('timeline');
      await expect(page.getByRole('region', { name: '체험 튜토리얼' })).toBeVisible();
      await page.getByRole('button', { name: '튜토리얼 건너뛰기' }).click();
      await addTask(page, '다시 나갈 때 사라질 업무');
      expect(apiRequests).toEqual([]);
      expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.endsWith(':demo')))).toEqual([]);
      expect(await page.evaluate(() => Object.keys(sessionStorage).filter(k => k.endsWith(':demo')))).toEqual([]);
      await page.goto('/');
      await page.goBack();
      await expect(page.locator('.task-row')).toHaveCount(11);
      await expect(page.getByRole('region', { name: '체험 튜토리얼' })).toBeVisible();
    } finally {
      await visitor.close();
      await sibling.close();
    }
  },
);

test(
  'API가 끊겨도 체험 편집·일정 계산·되돌리기·백업은 브라우저에서 동작',
  { tag: '@scenario-C213' },
  async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-09-23T12:00:00+09:00'));
    const calls: string[] = [];
    await page.route('**/api/**', route => {
      calls.push(route.request().url());
      return route.abort();
    });
    await openDemo(page);
    const before = await snapshot(page);
    await addTask(page, '오프라인 체험');
    await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
    expect(await snapshot(page)).toEqual(before);
    expect(calls).toEqual([]);
    await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
    await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
    const start = before.startDate,
      end = addDays(start, 7);
    await page.locator(`.days [data-date="${start}"]`).press('Enter');
    await page.locator(`.days [data-date="${end}"]`).press('Enter');
    await page.getByRole('button', { name: '전체 미루기 확정', exact: true }).click();
    await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
    await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
    expect(await snapshot(page)).toEqual(before);
    expect(calls).toEqual([]);
  },
);

test(
  '업무·카테고리 순서 변경과 취소, 날짜 보존, 검색·담당자별 보기 제한',
  { tag: '@scenario-C214' },
  async ({ page }) => {
    await openDemo(page);
    const dates = () =>
      page
        .locator('.task-row')
        .evaluateAll(rows =>
          Object.fromEntries(
            rows.map(r => [
              (r as HTMLElement).dataset.taskId,
              [(r as HTMLElement).dataset.start, (r as HTMLElement).dataset.end],
            ]),
          ),
        );
    const before = await dates();
    await moveRow(page, '방향 정리 업무 순서 이동');
    await expect(page.locator('.task-group[data-category-id="plan"] .task-row').first()).toHaveAttribute(
      'data-task-id',
      'demo-1',
    );
    expect(await dates()).toEqual(before);
    const handle = page.getByRole('button', { name: '기획 카테고리 순서 이동', exact: true });
    await handle.press('Space');
    await handle.press('ArrowDown');
    await handle.press('Escape');
    await expect(page.locator('.task-group').first()).toHaveAttribute('data-category-id', 'plan');
    await moveRow(page, '기획 카테고리 순서 이동');
    await expect(page.locator('.task-group').nth(1)).toHaveAttribute('data-category-id', 'plan');
    await expect(page.locator('.task-group[data-category-id="plan"] .task-row').first()).toHaveAttribute(
      'data-task-id',
      'demo-1',
    );
    expect(await dates()).toEqual(before);
    await page.getByLabel('업무 검색').fill('방향');
    await expect(page.locator('.reorder-handle').first()).toBeDisabled();
    await page.getByLabel('검색 지우기').click();
    await page.getByLabel('담당자 필터').selectOption('design');
    await expect(page.locator('.reorder-handle').first()).toBeDisabled();
    await page.getByLabel('담당자 필터').selectOption('all');
    await page.getByLabel('업무 그룹').selectOption('people');
    await expect(page.locator('.reorder-handle')).toHaveCount(0);
  },
);

test('튜토리얼 실제 순서 변경·막대 이동·전체 미루기·휴가·진행률 체험', { tag: '@scenario-C215' }, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-23T12:00:00+09:00'));
  await openDemo(page, false);
  const card = page.getByRole('region', { name: '체험 튜토리얼' });
  const next = () => page.getByRole('button', { name: '다음 단계', exact: true }).click();
  await page.getByLabel('체험 코스').selectOption('schedule');
  await card.getByRole('button', { name: '체험 시작', exact: true }).click();
  await moveRow(page, '방향 정리 업무 순서 이동');
  await expect(page.locator('.task-group[data-category-id="plan"] .task-row').first()).toHaveAttribute(
    'data-task-id',
    'demo-1',
  );
  await next();
  await moveRow(page, '기획 카테고리 순서 이동');
  await expect(page.locator('.task-group').nth(1)).toHaveAttribute('data-category-id', 'plan');
  await next();
  const bar = page.locator('.task-row[data-task-id="demo-0"] .task-bar').first();
  await bar.scrollIntoViewIfNeeded();
  const b = (await bar.boundingBox())!;
  // One working day; the former three-day target was a Chuseok holiday.
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 42, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(bar).toHaveAttribute('data-date', '2026-09-22');
  await next();
  await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
  await next();
  await expect(card).toContainText('미룰 사람과 방식을');
  await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
  await next();
  await expect(card).toContainText('얼마나 미룰지');
  const date = (await page.locator('.task-row[data-task-id="demo-0"]').getAttribute('data-start'))!;
  await page.locator(`.days [data-date="${date}"]`).press('Enter');
  await page.locator(`.days [data-date="${addDays(date, 7)}"]`).press('Enter');
  await expect(card).toContainText('미리보기를 확인');
  await page.getByRole('button', { name: '전체 미루기 확정', exact: true }).click();
  await next();
  await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
  await next();
  await expect(card).toContainText('휴가를 선택하고');
  await page.locator(`.days [data-date="${date}"]`).press('Enter');
  await expect(card).toContainText('날짜를 골랐어요');
  await page.getByRole('button', { name: '휴가 확정', exact: true }).click();
  await next();
  await page.locator('.task-row[data-task-id="demo-1"] .task-progress').click();
  const progress = page.getByRole('dialog', { name: '진행률 수정' });
  await expect
    .poll(
      () =>
        progress.evaluate(async element => {
          const positions: number[] = [];
          for (let frame = 0; frame < 20; frame++) {
            await new Promise(requestAnimationFrame);
            positions.push(element.getBoundingClientRect().top);
          }
          return Math.max(...positions) - Math.min(...positions);
        }),
      { message: '안내 말풍선 옆의 수정창이 위아래로 흔들리지 않아야 함' },
    )
    .toBeLessThan(1);
  await page.screenshot({ path: test.info().outputPath('stable-progress-popover.png') });
  await page.getByRole('button', { name: '100%', exact: true }).click();
  await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
  await next();
  await card.getByRole('button', { name: '자유롭게 체험하기', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('button', { name: '처음부터 체험하기' })).toBeVisible();
  expect((await snapshot(page)).tasks.find(task => task.id === 'demo-1')?.progress).toBe(100);
});

test(
  '모바일 튜토리얼 건너뛰기·재시작, 새로고침 시 보기와 데이터 초기화',
  { tag: '@scenario-C216' },
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDemo(page, false);
    await expect(page.getByRole('button', { name: '튜토리얼 건너뛰기' })).toBeInViewport();
    await expect(page.locator('.tutorial-card')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.screenshot({ path: test.info().outputPath('demo-mobile.png') });
    await page.getByRole('button', { name: '튜토리얼 건너뛰기' }).click();
    await addTask(page, '모바일 임시 업무');
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: '처음부터 체험하기' }).click();
    await expect(page.locator('.task-row')).toHaveCount(11);
    await expect(page.locator('.tutorial-card')).toBeVisible();
  },
);

test(
  '체험 JSON 복원 검증: 잘못된 참조·기간·날짜를 거절하고 정상 복원·되돌리기',
  { tag: '@scenario-C217' },
  async ({ page }) => {
    await openDemo(page);
    const before = await snapshot(page);
    await page.getByRole('button', { name: '일정표 메뉴' }).click();
    await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const invalid = [
      { ...before, categories: null },
      { ...before, tasks: [{ ...before.tasks[0], duration: 999999 }] },
      { ...before, tasks: [{ ...before.tasks[0], assigneeIds: ['missing'] }] },
      { ...before, startDate: '2026-02-31' },
      { ...before, tasks: [{ ...before.tasks[0], id: '__proto__' }] },
    ];
    for (const data of invalid) {
      page.once('dialog', d => d.accept());
      await page.locator('input[type=file]').setInputFiles({
        name: 'invalid.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(data)),
      });
      await expect(page.getByRole('alert').last()).toBeVisible();
      await expect(page.getByRole('dialog', { name: '프로젝트 설정' })).toBeVisible();
    }
    const restored = {
      ...before,
      name: '복원된 체험',
      tasks: before.tasks.map((t, i) => ({ ...t, progress: i === 0 ? 25 : t.progress })),
    };
    page.once('dialog', d => d.accept());
    await page.locator('input[type=file]').setInputFiles({
      name: 'valid.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(restored)),
    });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await snapshot(page)).toEqual(restored);
    await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
    expect(await snapshot(page)).toEqual(before);
    expect(errors).toEqual([]);
  },
);

test(
  '터치 손잡이로 순서와 다른 카테고리의 계층을 바꿔도 모든 날짜 보존',
  { tag: '@scenario-C353' },
  async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    try {
      await page.goto(test.info().project.use.baseURL! + '/demo');
      await page.getByRole('button', { name: '튜토리얼 건너뛰기' }).click();
      const cdp = await context.newCDPSession(page);
      const handle = page.getByRole('button', { name: '방향 정리 업무 순서 이동', exact: true });
      const a = (await handle.boundingBox())!,
        b = (await page.locator('.task-row[data-task-id="demo-1"]').boundingBox())!;
      const x = a.x + a.width / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: a.y + a.height / 2 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: b.y + b.height - 3 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(page.locator('.task-group[data-category-id="plan"] .task-row').first()).toHaveAttribute(
        'data-task-id',
        'demo-1',
      );
      const before = await snapshot(page);
      const from = (await handle.boundingBox())!,
        other = (await page.locator('.task-row[data-task-id="demo-2"]').boundingBox())!;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y: from.y + from.height / 2 }],
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: other.y + other.height / 2 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(page.locator('.task-row[data-task-id="demo-0"]')).toHaveAttribute('data-category-id', 'build');
      const after = await snapshot(page);
      expect(after.tasks.find(t => t.id === 'demo-0')!.parentId).toBe('demo-build-summary');
      expect(calculateSchedule(after)).toEqual(calculateSchedule(before));
      await expect(page.locator('.task-row')).toHaveCount(11);
    } finally {
      await context.close();
    }
  },
);

test(
  '계획이 있는 체험의 기간 수정·배정 해제·업무 삭제를 정리 후 검증하고 되돌리기',
  { tag: '@scenario-C218' },
  async ({ page }) => {
    await openDemo(page);
    await moveRow(page, '방향 정리 업무 순서 이동');
    const before = await snapshot(page),
      target = page.locator('.task-row[data-task-id="demo-1"]');
    await target.locator('.task-assignment-button').click();
    await page.getByLabel('작업 기간 (근무일)', { exact: true }).fill('4');
    await page.getByRole('button', { name: '배정 변경', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await snapshot(page)).tasks.find(t => t.id === 'demo-1')?.duration).toBe(4);
    await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
    expect(await snapshot(page)).toEqual(before);
    await target.locator('.task-assignment-button').click();
    await page.getByRole('button', { name: '배정 해제', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await snapshot(page)).tasks.find(t => t.id === 'demo-1')?.assigneeIds).toEqual([]);
    await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
    expect(await snapshot(page)).toEqual(before);
    await target.locator('.task-details-button').click();
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.task-row')).toHaveCount(10);
    const removed = await snapshot(page);
    expect(removed.plan!.some(p => p.taskId === 'demo-1')).toBe(false);
    await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
    expect(await snapshot(page)).toEqual(before);
  },
);

for (const today of ['2026-09-23', '2026-10-02'])
  test(
    `튜토리얼을 건너뛰고 바로 등록한 휴가도 공동 업무의 다른 담당자 날짜를 유지: ${today}`,
    { tag: '@scenario-C219' },
    async ({ page }) => {
      await page.clock.setFixedTime(new Date(`${today}T12:00:00+09:00`));
      await openDemo(page);
      const before = await snapshot(page);
      // The demo starts on Monday; near a month boundary that day is in the
      // previous month, while the timeline initially shows the current month.
      if (before.startDate.slice(0, 7) !== today.slice(0, 7))
        await page.getByRole('button', { name: '이전 달', exact: true }).click();
      const bars = () =>
        page.locator('.task-bar').evaluateAll(nodes =>
          nodes
            .filter(n => !n.getAttribute('data-people')!.split(',').includes('frontend'))
            .map(n => [
              n.getAttribute('data-task-id'),
              n.getAttribute('data-people'),
              n.getAttribute('data-date'),
              n.getAttribute('aria-label'),
            ])
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        );
      const others = await bars();
      await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
      await page.getByLabel('타임라인 조정 담당자').selectOption('frontend');
      await page.locator(`.days [data-date="${before.startDate}"]`).click();
      await page.getByRole('button', { name: '휴가 확정', exact: true }).click();
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
      expect(await bars()).toEqual(others);
      expect((await snapshot(page)).leaves[0]).toMatchObject({
        personId: 'frontend',
        start: before.startDate,
        end: before.startDate,
      });
      await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
      expect(await snapshot(page)).toEqual(before);
    },
  );
