import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { createOwnedWorkspace } from '../tests/productHelpers';
import { scaleBoard, scaleTask } from '../tests/scaleFixture';
import type { Board, BoardState } from '../src/types';
import { moveTutorialBar, tutorialMoveTarget } from './tutorialTestHelpers';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, id: string) => page.locator(`.task-row[data-task-id="${id}"]`);
const state = async (request: APIRequestContext, workspace: string): Promise<BoardState> =>
  (await request.get(`/api/state?workspace=${workspace}`)).json();
async function setup(page: Page, board: Board = scaleBoard(), readyTimeout = 5000) {
  const created = await createOwnedWorkspace(page.request, '배율 검증');
  const workspace = created.workspaceId as string;
  const response = await page.request.put(`/api/state?workspace=${workspace}`, {
    data: { revision: created.revision, data: board },
  });
  expect(response.ok()).toBe(true);
  const before = (await response.json()) as BoardState;
  await page.clock.setFixedTime(new Date('2026-10-14T12:00:00+09:00'));
  await page.goto(`/workspace/${workspace}`);
  await expect(page.locator('.task-row').first()).toBeVisible({ timeout: readyTimeout });
  return { workspace, before };
}
const geometry = async (page: Page, id: string, selector = '.task-bar') =>
  row(page, id)
    .locator(selector)
    .evaluateAll(elements =>
      elements.map(e => ({ left: parseFloat((e as HTMLElement).style.left), width: e.getBoundingClientRect().width })),
    );
async function zoom(page: Page, value: number) {
  await page.getByLabel('시간 눈금').selectOption(String(value));
  await expect(page.getByLabel('시간 눈금')).toHaveValue(String(value));
}
const writes = (page: Page) => {
  const requests: string[] = [];
  page.on('request', r => {
    if (new URL(r.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(r.method()))
      requests.push(r.method() + ' ' + r.url());
  });
  return requests;
};

for (const width of [1440, 390])
  test(`배율별 실제 막대·머리글·범위는 손 계산과 같다 ${width}`, { tag: '@scenario-C504' }, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    const { workspace, before } = await setup(page);
    const sent = writes(page);
    const timeline = page.locator('.timeline');
    expect(before.schedule.A.dates).toEqual(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-12']);
    for (const [scale, count, track, left, barWidth, end] of [
      [42, 195, 8190, 0, 0, '2027-06-30'],
      [12, 261, 3132, 24, 72, '2027-09-30'],
      [4, 522, 2088, 8, 24, '2028-09-30'],
      [2, 782, 1564, 4, 12, '2029-09-30'],
    ] as const) {
      await zoom(page, scale);
      await expect(timeline).toHaveAttribute('data-day-count', String(count));
      await expect(timeline).toHaveAttribute('data-range-end', end);
      expect(await page.locator('.date-header').evaluate(e => e.getBoundingClientRect().width)).toBe(track);
      if (scale === 42) {
        expect(await geometry(page, 'A')).toEqual([
          { left: 87, width: 162 },
          { left: 297, width: 36 },
        ]);
      } else {
        expect(await geometry(page, 'A')).toEqual([{ left, width: barWidth }]);
        expect(await geometry(page, 'S', '.summary-bar')).toEqual([{ left, width: barWidth }]);
        await expect(page.locator('.days .day,.vacation-row')).toHaveCount(0);
        if (width === 390) {
          const hint = (await page.locator('.scale-hint').boundingBox())!;
          const sheet = (await timeline.boundingBox())!;
          expect(hint.width).toBeGreaterThan(250);
          expect(hint.height).toBeLessThan(36);
          expect(hint.y + hint.height).toBeLessThanOrEqual(sheet.y);
        }
        await expect(row(page, 'A').locator('.task-bar')).toHaveAttribute('aria-label', /5일 참여/);
        const periods = page.locator('.periods > div');
        if (scale === 12) {
          expect(
            await page
              .locator('.months > div')
              .first()
              .evaluate(e => e.getBoundingClientRect().width),
          ).toBe(264);
          expect(await periods.evaluateAll(es => es.slice(0, 2).map(e => e.getBoundingClientRect().width))).toEqual([
            24, 60,
          ]);
          await expect(periods.nth(1)).toHaveAttribute('aria-label', '10/5');
        }
        if (scale === 4)
          expect(await periods.evaluateAll(es => es.slice(0, 3).map(e => e.getBoundingClientRect().width))).toEqual([
            88, 84, 92,
          ]);
        if (scale === 2) {
          expect(await periods.first().evaluate(e => e.getBoundingClientRect().width)).toBe(132);
          expect((await geometry(page, 'C'))[0].width).toBe(2);
        }
      }
      expect(await geometry(page, 'B')).toEqual(
        scale === 4 ? [{ left: 1216, width: 32 }] : scale === 2 ? [{ left: 608, width: 16 }] : [],
      );
      expect(
        await page
          .locator('.closed-day-column[data-date="2026-10-09"]')
          .evaluate(e => parseFloat((e as HTMLElement).style.left)),
      ).toBe(6 * scale);
      expect(
        await row(page, 'A')
          .locator('.today-column')
          .evaluate(e => parseFloat((e as HTMLElement).style.left)),
      ).toBe(9 * scale);
      expect(
        await row(page, 'M')
          .locator('.milestone-marker')
          .evaluate(e => parseFloat((e as HTMLElement).style.left)),
      ).toBe(10 * scale + scale / 2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.screenshot({ path: info.outputPath(`quarter-${width}.png`) });
    await zoom(page, 42);
    expect((await state(page.request, workspace)).data).toEqual(before.data);
    expect((await state(page.request, workspace)).revision).toBe(before.revision);
    expect(sent).toEqual([]);
  });

test('배율 기억은 공간별이고 체험은 재방문 때 일 단위로 열린다', { tag: '@scenario-C505' }, async ({ page }) => {
  const { workspace, before } = await setup(page);
  const sent = writes(page);
  await zoom(page, 2);
  await page.reload();
  await expect(page.getByLabel('시간 눈금')).toHaveValue('2');
  expect((await state(page.request, workspace)).data).toEqual(before.data);
  expect(sent).toEqual([]);
  await page.goto('/demo');
  await button(page, '튜토리얼 건너뛰기').click();
  await zoom(page, 2);
  await page.reload();
  await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
  expect(await page.evaluate(() => localStorage.getItem('moa:view:1:demo'))).toBeNull();
});

for (const scale of [12, 4, 2])
  test(
    `거친 배율 ${scale}의 포인터·키보드·빈칸은 저장하지 않고 업무 정보는 열린다`,
    { tag: '@scenario-C506' },
    async ({ page }) => {
      const { workspace, before } = await setup(page);
      await zoom(page, scale);
      const sent = writes(page);
      const bar = row(page, 'A').locator('.task-bar');
      await bar.scrollIntoViewIfNeeded();
      const box = (await bar.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 8 });
      await page.mouse.up();
      await bar.focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowLeft');
      const track = row(page, 'A').locator('.task-track');
      const rect = (await track.boundingBox())!;
      await page.mouse.move(rect.x + 200, rect.y + 35);
      await page.mouse.down();
      await page.mouse.move(rect.x + 300, rect.y + 35, { steps: 5 });
      await page.mouse.up();
      await expect(page.locator('.range-assignment-popover,.schedule-popover,.range-selection-cell')).toHaveCount(0);
      // Arrow keys may scroll the native viewport; bring the diamond out from behind the sticky column.
      await page.locator('.timeline').evaluate(e => (e.scrollLeft = 0));
      await expect.poll(() => page.locator('.timeline').evaluate(e => e.scrollLeft)).toBe(0);
      const milestone = row(page, 'M').locator('.milestone-marker');
      const m = (await milestone.boundingBox())!;
      expect(
        await milestone.evaluate((e, p) => e.contains(document.elementFromPoint(p.x, p.y)), {
          x: m.x + m.width / 2,
          y: m.y + m.height / 2,
        }),
      ).toBe(true);
      await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
      await page.mouse.down();
      await page.mouse.move(m.x + 100, m.y + 5, { steps: 5 });
      await page.mouse.up();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await bar.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await bar.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await milestone.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await row(page, 'S').locator('.summary-bar').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      const after = await state(page.request, workspace);
      expect(after.data).toEqual(before.data);
      expect(after.revision).toBe(before.revision);
      expect(sent).toEqual([]);
    },
  );

test('범위 이전·다음과 오늘은 배율별 간격만큼 보기만 옮긴다', { tag: '@scenario-C507' }, async ({ page }) => {
  const { workspace, before } = await setup(page);
  const sent = writes(page);
  for (const value of [12, 4, 2]) {
    await button(page, '오늘').click();
    await zoom(page, value);
    await button(page, value === 2 ? '다음 분기' : '다음 달').click();
    await expect(page.locator('.timeline')).toHaveAttribute(
      'data-range-start',
      value === 2 ? '2027-01-01' : '2026-11-01',
    );
    if (value === 2) {
      await expect(page.locator('.timeline')).toHaveAttribute('data-day-count', '782');
      await expect(page.locator('.timeline')).toHaveAttribute('data-range-end', '2029-12-31');
      expect(
        await page
          .locator('.periods > div')
          .first()
          .evaluate(e => e.getBoundingClientRect().width),
      ).toBe(128);
    }
    await button(page, value === 2 ? '이전 분기' : '이전 달').click();
    await expect(page.locator('.timeline')).toHaveAttribute('data-range-start', '2026-10-01');
  }
  await page.locator('.timeline').evaluate(e => (e.scrollLeft = 1000));
  await button(page, '오늘').click();
  await expect.poll(() => page.locator('.timeline').evaluate(e => e.scrollLeft)).toBeLessThan(100);
  expect((await state(page.request, workspace)).revision).toBe(before.revision);
  expect(sent).toEqual([]);
});

test(
  '배율을 바꿔도 보던 날짜를 유지하고 이전·다음은 보이는 달부터 옮긴다',
  { tag: '@scenario-C515' },
  async ({ page }) => {
    const { workspace, before } = await setup(page);
    const sent = writes(page);
    const timeline = page.locator('.timeline'),
      visible = page.getByLabel('화면에 보이는 월');
    // 2026-12-01 is weekday 43 from 10/1; the 10/9 holiday keeps its column.
    await timeline.evaluate(e => (e.scrollLeft = 43 * 42));
    await expect(visible).toHaveText(/^2026년 12월/);
    for (const [scale, left] of [
      [4, 172],
      [2, 86],
      [12, 516],
      [26, 1118],
      [42, 1806],
    ] as const) {
      await zoom(page, scale);
      await expect.poll(() => timeline.evaluate(e => e.scrollLeft)).toBe(left);
      await expect(visible).toHaveText(/^2026년 12월/);
      await expect(timeline).toHaveAttribute('data-range-start', '2026-10-01');
    }
    // Weekday 250 is 2027-09-16: the next month follows the visible month, not the range start.
    await zoom(page, 4);
    await timeline.evaluate(e => (e.scrollLeft = 1000));
    await expect(visible).toHaveText(/^2027년 9월/);
    await button(page, '다음 달').click();
    await expect(timeline).toHaveAttribute('data-range-start', '2027-10-01');
    await expect(visible).toHaveText(/^2027년 10월/);
    await zoom(page, 2);
    await button(page, '이전 분기').click();
    await expect(timeline).toHaveAttribute('data-range-start', '2027-07-01');
    // Weekday 210 from 7/1 is 2028-04-20, past the daily range end 2028-03-31: start at April, 13 weekdays in.
    await timeline.evaluate(e => (e.scrollLeft = 420));
    await zoom(page, 42);
    await expect(timeline).toHaveAttribute('data-range-start', '2028-04-01');
    await expect.poll(() => timeline.evaluate(e => e.scrollLeft)).toBe(13 * 42);
    await expect(visible).toHaveText(/^2028년 4월/);
    expect((await state(page.request, workspace)).revision).toBe(before.revision);
    expect(sent).toEqual([]);
  },
);

for (const action of ['담당자 일정 조정', '휴가 등록'])
  test(`D26 ${action}은 왼쪽 날짜를 보존하고 일 단위로 진입한다`, { tag: '@scenario-C509' }, async ({ page }) => {
    const { workspace, before } = await setup(page);
    await zoom(page, 2);
    const timeline = page.locator('.timeline');
    await timeline.evaluate(e => (e.scrollLeft = 40));
    const sent = writes(page);
    await button(page, action).click();
    await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
    await expect(page.getByText('날짜를 고르기 위해 일 단위 눈금으로 바꿨어요', { exact: true })).toBeVisible();
    await expect(page.locator('.person-adjusting')).toBeVisible();
    await expect(timeline).toHaveAttribute('data-range-start', '2026-10-01');
    await expect.poll(() => timeline.evaluate(e => e.scrollLeft)).toBe(840);
    await button(page, '취소').click();
    await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
    expect((await state(page.request, workspace)).data).toEqual(before.data);
    expect((await state(page.request, workspace)).revision).toBe(before.revision);
    expect(sent).toEqual([]);
  });

test('D26 먼 날짜와 휴가 관리의 날짜 선택 진입도 일 단위를 유지한다', { tag: '@scenario-C510' }, async ({ page }) => {
  const { workspace, before } = await setup(page);
  await page.setViewportSize({ width: 1000, height: 900 });
  await zoom(page, 2);
  await page.locator('.timeline').evaluate(e => (e.scrollLeft = 608));
  await expect.poll(() => page.locator('.timeline').evaluate(e => e.scrollLeft)).toBe(608);
  const sent = writes(page);
  await button(page, '담당자 일정 조정').click();
  await expect(page.locator('.timeline')).toHaveAttribute('data-range-start', '2027-12-01');
  await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
  await button(page, '취소').click();
  await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
  await zoom(page, 2);
  await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
  await page.getByRole('button', { name: /휴가 관리/ }).click();
  await expect(page.getByLabel('시간 눈금')).toHaveValue('2'); // Merely opening a form does not change the scale.
  await page.getByRole('dialog').getByRole('button', { name: '휴가 등록', exact: true }).click();
  await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
  await button(page, '취소').click();
  expect((await state(page.request, workspace)).data).toEqual(before.data);
  expect(sent).toEqual([]);
});

test(
  '분기 1000행·782일은 5초 안에 표시하고 일 단위보다 DOM이 작다',
  { tag: '@scenario-C511' },
  async ({ page }, info) => {
    test.setTimeout(90000);
    const board = scaleBoard();
    board.allowOverlap = true;
    board.tasks = Array.from({ length: 1000 }, (_, i) => scaleTask(`t${i}`));
    // Initial daily loading is setup; the five-second contract starts at the quarter switch below.
    await setup(page, board, 30000);
    await expect(page.locator('.task-row')).toHaveCount(1000);
    const dailyNodes = await page.locator('.timeline').locator('*').count();
    const start = Date.now();
    await zoom(page, 2);
    await expect(page.locator('.timeline')).toHaveAttribute('data-scale', 'quarter');
    await expect(page.locator('.timeline')).toHaveAttribute('data-day-count', '782');
    await expect(page.locator('.task-row')).toHaveCount(1000);
    await expect(row(page, 't999').locator('.task-bar')).toHaveCSS('width', '2px');
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(5000);
    const quarterNodes = await page.locator('.timeline').locator('*').count();
    expect(quarterNodes).toBeLessThan(dailyNodes);
    await info.attach('render-metric', {
      body: JSON.stringify({ elapsed, dailyNodes, quarterNodes, rows: 1000, weekdays: 782 }),
      contentType: 'application/json',
    });
  },
);

for (const scale of [12, 4])
  test(
    `다른 탭에서 먼 업무로 이동 ${scale}은 필요한 경우에만 범위를 옮긴다`,
    { tag: '@scenario-C508' },
    async ({ page }) => {
      const { workspace, before } = await setup(page);
      await zoom(page, scale);
      const sent = writes(page);
      await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
      await page
        .locator('.workload-person tbody tr')
        .filter({ hasText: '업무 B' })
        .getByRole('button', { name: '간트에서 보기', exact: true })
        .click();
      await expect(page.getByRole('tab', { name: '일정', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByLabel('시간 눈금')).toHaveValue(String(scale));
      await expect(page.locator('.timeline')).toHaveAttribute(
        'data-range-start',
        scale === 12 ? '2027-12-01' : '2026-10-01',
      );
      await expect(row(page, 'B').locator('.task-bar')).toBeInViewport();
      expect((await state(page.request, workspace)).revision).toBe(before.revision);
      expect(sent).toEqual([]);
    },
  );

test('배율 전환은 필터·묶기·접힘·막대 색을 보존한다', { tag: '@scenario-C512' }, async ({ page }) => {
  const { workspace, before } = await setup(page);
  const sent = writes(page);
  await page.getByLabel('막대 색', { exact: true }).selectOption('status');
  await page.getByRole('button', { name: /프로젝트.*5/ }).click();
  await expect(page.locator('.task-row')).toHaveCount(0);
  await zoom(page, 2);
  await expect(page.locator('.task-row')).toHaveCount(0);
  await page.getByRole('button', { name: /프로젝트.*5/ }).click();
  await expect(page.locator('.task-row')).toHaveCount(5);
  await page.getByLabel('업무 그룹').selectOption('people');
  await zoom(page, 4);
  await expect(page.getByLabel('업무 그룹')).toHaveValue('people');
  await page.getByLabel('담당자 필터').selectOption('q');
  await zoom(page, 12);
  await expect(page.getByLabel('담당자 필터')).toHaveValue('q');
  await expect(page.getByLabel('막대 색', { exact: true })).toHaveValue('status');
  expect((await state(page.request, workspace)).data).toEqual(before.data);
  expect(sent).toEqual([]);
});

test('거친 배율에서 시작한 전체 튜토리얼을 실제 조작으로 끝낸다', { tag: '@scenario-C513' }, async ({ page }, info) => {
  test.setTimeout(90000);
  const api: string[] = [],
    errors: string[] = [];
  page.on('request', r => {
    if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-10-14T12:00:00+09:00'));
  await page.goto('/demo');
  await button(page, '튜토리얼 건너뛰기').click();
  await zoom(page, 2);
  await button(page, '안내 선택').click();
  await page.getByRole('button', { name: /전체 흐름 · 7단계/ }).click();
  await button(page, '체험 시작').click();
  await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
  const card = page.locator('.tutorial-card'),
    next = () => button(page, '다음 단계').click();
  const bar = row(page, 'demo-1').locator('.task-bar').first();
  await bar.scrollIntoViewIfNeeded();
  const target = await tutorialMoveTarget(page, bar);
  await moveTutorialBar(page, bar, target.date);
  await expect(bar).toHaveAttribute('data-date', target.date);
  await expect(page.locator('.tutorial-complete')).toBeVisible();
  await next();
  for (const [name, value] of [
    ['사용자 흐름 설계 산출물', '검토 자료'],
    ['사용자 흐름 설계 완료 기준', '검토 완료'],
  ]) {
    await button(page, name).click();
    const input = page.getByRole('textbox', { name, exact: true });
    await input.press('ControlOrMeta+a');
    await input.pressSequentially(value);
    await input.press('Enter');
    await expect(button(page, name)).toHaveText(value);
  }
  await expect(page.locator('.tutorial-complete')).toBeVisible();
  await next();
  await page.getByLabel('방향 정리 디자인 투입률', { exact: true }).fill('50');
  await button(page, '투입량 저장').click();
  await expect(page.locator('.tutorial-complete')).toBeVisible();
  await next();
  await page.getByLabel('인력·공수 단위').selectOption('monthly');
  await expect(page.locator('.tutorial-complete')).toBeVisible();
  await next();
  await page.getByLabel('인력·공수 보기').selectOption('tasks');
  await expect(page.locator('.tutorial-complete')).toBeVisible();
  await next();
  await expect(card).toHaveAttribute('data-step', 'complete');
  await page.screenshot({ path: info.outputPath('tutorial-complete.png') });
  await button(page, '자유롭게 체험하기').click();
  await expect(card).toHaveCount(0);
  expect(api).toEqual([]);
  expect(errors).toEqual([]);
});

test(
  '공유 방문자도 배율을 바꾸고 업무 정보를 조회한다',
  { tag: '@scenario-C514' },
  async ({ page, browser, baseURL }) => {
    const { workspace, before } = await setup(page);
    const { url } = await (await page.request.post(`/api/workspaces/${workspace}/share`, { data: {} })).json();
    const context = await browser.newContext({ baseURL });
    try {
      const visitor = await context.newPage();
      await visitor.clock.setFixedTime(new Date('2026-10-14T12:00:00+09:00'));
      await visitor.goto(url);
      const sent = writes(visitor);
      await zoom(visitor, 2);
      await row(visitor, 'A').locator('.task-bar').click();
      await expect(visitor.getByRole('dialog')).toBeVisible();
      await expect(visitor.getByLabel('업무명', { exact: true })).toHaveCount(0);
      expect((await state(page.request, workspace)).data).toEqual(before.data);
      expect(sent).toEqual([]);
    } finally {
      await context.close();
    }
  },
);
