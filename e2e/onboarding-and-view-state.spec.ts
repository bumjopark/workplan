import { expect, test, type Page } from '@playwright/test';
import { createOwnedWorkspace } from '../tests/productHelpers';
import { auditBoard } from '../tests/coreAuditFixtures';
import { demoState } from '../src/demo';
import type { BoardState } from '../src/types';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function demo(page: Page) {
  await page.goto('/demo');
  await button(page, '튜토리얼 건너뛰기').click();
}
for (const width of [390, 1440])
  test(
    `안내 종료는 보던 날짜와 막대 위치를 유지하고 기능 안내는 입력을 초기화하지 않는다 ${width}`,
    { tag: '@scenario-C238' },
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/demo');
      await button(page, '체험 시작').click();
      await expect(page.locator('.task-row[data-task-id="demo-1"] .task-bar').first()).toBeInViewport();
      const view = () => page.locator('.timeline').evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }));
      const before = await view();
      await button(page, '튜토리얼 건너뛰기').click();
      expect((await view()).left).toBe(before.left);
      await expect(page.locator('.task-row[data-task-id="demo-1"] .task-bar').first()).toBeInViewport();
      await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
      const input = page.getByLabel('방향 정리 디자인 투입률', { exact: true });
      await input.fill('75');
      await button(page, '투입량 저장').click();
      await button(page, '이 기능 안내').click();
      await expect(page.locator('.tutorial-card')).toHaveAttribute('data-course', 'workload');
      await expect(page.getByLabel('체험 코스')).toHaveValue('workload');
      await button(page, '다음 단계').click();
      await expect(input).toHaveValue('75');
      await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'workload-monthly');
      await button(page, '다음 단계').click();
      await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'workload-tasks');
      await expect(input).toHaveValue('75');
      await button(page, '자유롭게 체험하기').click();
      await button(page, '안내 선택').click();
      await expect(page.getByRole('region', { name: '안내 선택' })).toContainText('전체 흐름');
      await page.screenshot({ path: info.outputPath('course-picker.png') });
    },
  );

test(
  '저장 알림과 안내는 업무 정보 창의 버튼 중앙을 가리지 않는다',
  { tag: '@scenario-C242' },
  async ({ page }, info) => {
    await page.goto('/demo');
    await button(page, '체험 시작').click();
    await button(page, '다음 단계').click();
    await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'wbs-table');
    await button(page, '다음 단계').click();
    await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'workload');
    await page.getByLabel('방향 정리 디자인 투입률', { exact: true }).fill('50');
    await button(page, '투입량 저장').click();
    await button(page, '이전 단계').click();
    await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'wbs-table');
    // A WBS cell save shows the toast; the task form opened next must stay clickable.
    await button(page, '사용자 흐름 설계 산출물').click();
    await page.getByRole('textbox', { name: '사용자 흐름 설계 산출물', exact: true }).fill('사용자 흐름도');
    await page.getByRole('textbox', { name: '사용자 흐름 설계 산출물', exact: true }).press('Enter');
    await expect(page.locator('.toast')).toBeVisible();
    await button(page, '사용자 흐름 설계 업무 정보 편집').click();
    const save = button(page, '변경 사항 저장');
    await save.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        save.evaluate(el => {
          const b = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        }),
      )
      .toBe(true);
    await page.screenshot({ path: info.outputPath('uncovered-dialog.png') });
    await save.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  },
);

test(
  '공유 상세를 열어 둔 동안 다른 편집자의 변경과 삭제가 반영된다',
  { tag: '@scenario-C243' },
  async ({ page: owner, browser, baseURL }) => {
    const created = await createOwnedWorkspace(owner.request, '실시간 조회');
    const workspace = created.workspaceId;
    let state: BoardState = await (
      await owner.request.put(`/api/state?workspace=${workspace}`, {
        data: { revision: created.revision, data: auditBoard() },
      })
    ).json();
    const { url } = await (await owner.request.post(`/api/workspaces/${workspace}/share`, { data: {} })).json();
    const context = await browser.newContext({ baseURL });
    try {
      const viewer = await context.newPage();
      await viewer.goto(url);
      await viewer.locator('.task-details-button').first().click();
      const task = state.data.tasks[0];
      task.notes = '다른 편집자의 최신 메모';
      state = await (
        await owner.request.put(`/api/state?workspace=${workspace}`, {
          data: { revision: state.revision, data: state.data },
        })
      ).json();
      await expect(viewer.getByRole('dialog')).toContainText('다른 편집자의 최신 메모', { timeout: 10000 });
      state.data.tasks = state.data.tasks.filter(t => t.id !== task.id);
      delete state.data.plan;
      expect(
        (
          await owner.request.put(`/api/state?workspace=${workspace}`, {
            data: { revision: state.revision, data: state.data },
          })
        ).ok(),
      ).toBe(true);
      await expect(viewer.getByRole('dialog')).toContainText('이 업무가 삭제됐어요', { timeout: 10000 });
    } finally {
      await context.close();
    }
  },
);

test('새 공간은 시작 안내만 따라 담당자·업무·배정을 만들 수 있다', { tag: '@scenario-C244' }, async ({ page }) => {
  const state = await createOwnedWorkspace(page.request, '첫 일정');
  await page.goto(`/workspace/${state.workspaceId}`);
  const guide = page.getByRole('region', { name: '첫 일정 만들기' });
  await expect(guide).toBeVisible();
  await button(page, '1. 담당자 추가').click();
  await button(page, '담당자 추가').click();
  await page.getByLabel('팀원 1 이름').fill('민수');
  await page.getByRole('dialog').getByRole('button', { name: '저장', exact: true }).click();
  await button(page, '2. 첫 업무 작성').click();
  await page.getByLabel('업무명').fill('처음 작성한 업무');
  await page.getByRole('dialog').getByRole('button', { name: '업무 추가', exact: true }).click();
  await button(page, '3. 담당자와 기간 배정').click();
  await page.getByRole('checkbox', { name: '민수', exact: true }).check();
  await page.getByLabel('작업 기간 (근무일)').fill('3');
  await button(page, '배정하기').click();
  await expect(guide).toHaveCount(0);
  await expect(page.locator('.task-bar').first()).toBeVisible();
});

test(
  '페이지 숨김·재진입은 진행 중 조회를 취소하고 새 요청으로 재개한다',
  { tag: '@scenario-C245' },
  async ({ page }) => {
    const created = await createOwnedWorkspace(page.request, '조회 수명');
    const events: string[] = [];
    await page.addInitScript(() => {
      const nativeFetch = window.fetch.bind(window);
      (window as Window & { pollEvents?: string[] }).pollEvents = [];
      window.fetch = (...args) => {
        if (String(args[0]).startsWith('/api/state?')) {
          const log = (window as unknown as Window & { pollEvents: string[] }).pollEvents;
          log.push('request');
          args[1]?.signal?.addEventListener('abort', () => log.push('abort'));
        }
        return nativeFetch(...args);
      };
    });
    await page.goto(`/workspace/${created.workspaceId}`);
    await expect(page.locator('.planner-shell')).toBeVisible();
    let release!: () => void;
    const wait = new Promise<void>(resolve => {
      release = resolve;
    });
    await page.route('**/api/state?*', async route => {
      events.push('pending');
      await wait;
      await route.continue().catch(() => {});
    });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => events.length).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    expect(await page.evaluate(() => (window as unknown as Window & { pollEvents: string[] }).pollEvents)).toContain(
      'abort',
    );
    release();
    await page.unroute('**/api/state?*');
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow')));
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as Window & { pollEvents: string[] }).pollEvents.filter(e => e === 'request').length,
        ),
      )
      .toBeGreaterThanOrEqual(3);
    await expect(page.locator('.sync-status')).not.toContainText('연결');
  },
);

for (const [tab, course] of [
  ['인력·공수', 'workload'],
  ['WBS', 'wbs'],
] as const)
  test(`${tab}만 배우는 기능별 안내의 실제 입력과 완료`, { tag: '@scenario-C248' }, async ({ page }, info) => {
    await demo(page);
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await button(page, '이 기능 안내').click();
    await expect(page.locator('.tutorial-card')).toHaveAttribute('data-course', course);
    if (course === 'workload') {
      await page.getByLabel('방향 정리 디자인 투입률', { exact: true }).fill('50');
      await button(page, '투입량 저장').click();
    } else {
      for (const [name, value] of [
        ['사용자 흐름 설계 산출물', '합의서'],
        ['사용자 흐름 설계 완료 기준', '검토 완료'],
      ]) {
        await button(page, name).click();
        await page.getByRole('textbox', { name, exact: true }).fill(value);
        await page.getByRole('textbox', { name, exact: true }).press('Enter');
      }
    }
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    await page.screenshot({ path: info.outputPath('individual-complete.png') });
    if (course === 'workload') {
      await button(page, '다음 단계').click();
      await page.getByLabel('인력·공수 단위').selectOption('monthly');
      await expect(page.locator('.tutorial-complete')).toBeVisible();
      await button(page, '다음 단계').click();
      await page.getByLabel('인력·공수 보기').selectOption('tasks');
      await expect(page.locator('.tutorial-complete')).toBeVisible();
    }
    await button(page, '자유롭게 체험하기').click();
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
  });

for (const mode of ['체험', '개인'] as const)
  test(
    `${mode}: 다른 메뉴에서 편집한 뒤 일정의 가로·세로 위치로 돌아온다`,
    { tag: '@scenario-C249' },
    async ({ page }, info) => {
      await page.setViewportSize({ width: 1024, height: 667 });
      if (mode === '체험') {
        await page.goto('/demo');
        await button(page, '체험 시작').click();
        await button(page, '튜토리얼 건너뛰기').click();
      } else {
        const space = await createOwnedWorkspace(page.request, '메뉴 왕복');
        expect(
          (
            await page.request.put(`/api/state?workspace=${space.workspaceId}`, {
              data: { revision: space.revision, data: demoState().data },
            })
          ).ok(),
        ).toBe(true);
        await page.goto(`/workspace/${space.workspaceId}`);
        await expect(page.locator('.task-bar').first()).toBeVisible();
      }
      const timeline = page.locator('.timeline');
      const position = () => timeline.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }));
      await timeline.hover();
      const destination = await timeline.evaluate(el => ({
        left: Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + 350),
        top: Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + 150),
      }));
      await page.mouse.wheel(350, 150);
      // WebKit animates wheel input; capture the completed move, not an intermediate frame.
      await expect.poll(position).toEqual(destination);
      expect(destination.left).toBeGreaterThan(200);
      expect(destination.top).toBeGreaterThan(20);
      const before = await position();
      await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
      await page.getByLabel('방향 정리 디자인 투입률', { exact: true }).fill('50');
      await button(page, '투입량 저장').click();
      await expect(button(page, '투입량 저장')).toBeDisabled();
      await page.getByRole('tab', { name: '일정', exact: true }).click();
      await expect.poll(position).toEqual(before);
      for (const tab of ['WBS', '인력·공수']) {
        await page.getByRole('tab', { name: tab, exact: true }).click();
        await expect(page.locator('.legacy-documents')).toHaveCount(mode === '체험' ? 0 : 1);
        if (mode === '개인') await expect(page.locator('.legacy-documents')).not.toHaveAttribute('open', '');
        await page.getByRole('tab', { name: '일정', exact: true }).click();
        await expect.poll(position).toEqual(before);
      }
      await page.screenshot({ path: info.outputPath('schedule-return.png') });
    },
  );

test(
  '전체 안내에서 인력 수정 후 종료해도 일정의 날짜 위치가 유지된다',
  { tag: '@scenario-C250' },
  async ({ page }, info) => {
    // Put the tutorial task away from the month boundary so returning to zero cannot pass.
    await page.clock.setFixedTime(new Date('2026-10-14T12:00:00+09:00'));
    await page.goto('/demo');
    await button(page, '체험 시작').click();
    const position = () => page.locator('.timeline').evaluate(el => el.scrollLeft);
    await expect.poll(position).toBeGreaterThan(100);
    const before = await position();
    await button(page, '다음 단계').click();
    await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'wbs-table');
    await button(page, '다음 단계').click();
    await expect(page.locator('.tutorial-card')).toHaveAttribute('data-step', 'workload');
    await page.getByLabel('방향 정리 디자인 투입률', { exact: true }).fill('50');
    await button(page, '투입량 저장').click();
    await expect(page.locator('.tutorial-complete')).toBeVisible();
    await button(page, '튜토리얼 건너뛰기').click();
    await page.getByRole('tab', { name: '일정', exact: true }).click();
    await expect.poll(position).toBe(before);
    await page.screenshot({ path: info.outputPath('tutorial-schedule-return.png') });
  },
);

test(
  '느린 페이지 이탈 중에는 새 조회를 시작하지 않고 취소 후 조작하면 재개한다',
  { tag: '@scenario-C251' },
  async ({ page }) => {
    const created = await createOwnedWorkspace(page.request, '이탈 대기');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const rejections: string[] = [];
    page.on('console', message => {
      if (message.text().startsWith('[scenario-navigation-unhandled]')) rejections.push(message.text());
    });
    await page.addInitScript(() => {
      window.addEventListener('unhandledrejection', event =>
        console.error('[scenario-navigation-unhandled]', String(event.reason)),
      );
    });
    const requests: string[] = [];
    page.on('request', r => {
      if (new URL(r.url()).pathname === '/api/state') requests.push(r.url());
    });
    await page.goto(`/workspace/${created.workspaceId}`);
    await expect(page.locator('.planner-shell')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
    const stopped = requests.length;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    // Exercise the timer boundary while beforeunload has fired but pagehide has not.
    await page.waitForTimeout(3600);
    expect(requests.length).toBe(stopped);
    await page.keyboard.press('Escape');
    await expect.poll(() => requests.length).toBeGreaterThan(stopped);
    await expect(page.locator('.sync-status')).not.toContainText('연결');
    // Also exercise an actual pending navigation, not only synthetic lifecycle
    // events. The old one-off browser scripts checked this WebKit failure mode.
    let release!: () => void,
      pending = false;
    const hold = new Promise<void>(resolve => {
      release = resolve;
    });
    await page.route('**/__scenario-exit', async route => {
      pending = true;
      await hold;
      await route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<meta charset="utf-8"><h1>Navigation complete</h1>',
      });
    });
    const navigation = page.goto('/__scenario-exit');
    try {
      await expect.poll(() => pending).toBe(true);
      const duringExit = requests.length;
      await page.waitForTimeout(3600); // Cross the real 3-second polling boundary.
      expect(requests.length).toBe(duringExit);
      // Chromium waits for the next execution context if we evaluate during a
      // pending navigation. Observe outside the page so the response can release.
      expect(rejections).toEqual([]);
    } finally {
      release();
      await navigation;
    }
    await expect(page.getByRole('heading', { name: 'Navigation complete' })).toBeVisible();
    expect(errors).toEqual([]);
    expect(rejections).toEqual([]);
  },
);
