import { expect, test, type Locator, type Page } from '@playwright/test';
import { addDays } from '../src/types';
import { tutorialMoveTarget, moveTutorialBar, uncovered } from './tutorialTestHelpers';

async function drag(
  page: Page,
  source: Locator,
  target: Locator,
  edge: 'top' | 'bottom' | 'center' = 'center',
  touch = false,
) {
  const a = (await source.boundingBox())!,
    b = (await target.boundingBox())!;
  const from = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const to = {
    x: from.x >= b.x && from.x < b.x + b.width ? from.x : b.x + b.width / 2,
    y: edge === 'bottom' ? b.y + b.height - 4 : edge === 'top' ? b.y + 4 : b.y + b.height / 2,
  };
  // Verify actual hit testing; neither forced clicks nor keyboard shortcuts may bypass the overlay.
  expect(await source.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), from)).toBe(true);
  expect(await target.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), to)).toBe(true);
  const checkReorderNotice = async () => {
    if (
      (await page.locator('.tutorial-card').count()) &&
      (await source.evaluate(element => element.matches('.reorder-handle')))
    ) {
      await expect(page.locator('.reorder-instruction')).toBeVisible();
      await uncovered(page, page.locator('.reorder-instruction'));
    }
  };
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    for (let i = 1; i <= 15; i++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 15, y: from.y + ((to.y - from.y) * i) / 15 }],
      });
    await checkReorderNotice();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 15 });
    await checkReorderNotice();
    await page.mouse.up();
  }
}

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
  { width: 390, height: 667 },
]) {
  test(
    `마우스만으로 튜토리얼 11단계 완료 ${viewport.width}x${viewport.height}`,
    { tag: '@scenario-C303' },
    async ({ page }) => {
      await page.setViewportSize(viewport);
      const errors: string[] = [],
        api: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('request', r => {
        if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
      });
      await page.goto('/demo');
      await expect(page.locator('.task-row')).toHaveCount(11);
      const start = (await page.locator('.task-row[data-task-id="demo-0"]').getAttribute('data-start'))!;
      const card = page.getByRole('region', { name: '체험 튜토리얼' });
      const next = () => page.getByRole('button', { name: '다음 단계', exact: true }).click();
      await page.getByLabel('체험 코스').selectOption('schedule');
      await card.getByRole('button', { name: '체험 시작', exact: true }).click();
      await test.step('업무와 카테고리를 제목 옆 손잡이로 이동', async () => {
        await drag(
          page,
          page.getByRole('button', { name: '방향 정리 업무 순서 이동', exact: true }),
          page.locator('.task-row[data-task-id="demo-1"]'),
          'bottom',
        );
        await expect(page.locator('.task-group[data-category-id="plan"] .task-row').first()).toHaveAttribute(
          'data-task-id',
          'demo-1',
        );
        await next();
        const target = page.locator('.task-group[data-category-id="build"] .group-label');
        await page.screenshot({ path: test.info().outputPath('category-step.png') });
        await drag(page, page.getByRole('button', { name: '기획 카테고리 순서 이동', exact: true }), target, 'bottom');
        await expect(page.locator('.task-group').nth(1)).toHaveAttribute('data-category-id', 'plan');
        await expect(page.locator('.task-group[data-category-id="plan"] .task-row')).toHaveCount(2);
        await next();
      });
      await test.step('일정 막대를 다음 업무일로 이동', async () => {
        const bar = page.locator('.task-row[data-task-id="demo-0"] .task-bar').first();
        await expect(bar).toBeInViewport();
        const target = await tutorialMoveTarget(page, bar);
        await moveTutorialBar(page, bar, target.date);
        await expect(bar).toHaveAttribute('data-date', target.date);
        await next();
      });
      await test.step('전체 미루기 날짜를 드래그하고 확정', async () => {
        await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
        await next();
        await expect(card).toContainText('미룰 사람과 방식을');
        await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
        await next();
        await expect(card).toContainText('얼마나 미룰지');
        await drag(
          page,
          page.locator(`.days [data-date="${start}"]`),
          page.locator(`.days [data-date="${addDays(start, 1)}"]`),
        );
        await expect(card).toContainText('미리보기를 확인');
        await page.screenshot({ path: test.info().outputPath('shift-review.png') });
        await page.getByRole('button', { name: '전체 미루기 확정', exact: true }).click();
        await next();
      });
      await test.step('휴가 날짜를 드래그하고 확정', async () => {
        await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
        await next();
        await expect(card).toContainText('휴가를 선택하고');
        await drag(
          page,
          page.locator(`.days [data-date="${start}"]`),
          page.locator(`.days [data-date="${addDays(start, 1)}"]`),
        );
        await expect(card).toContainText('날짜를 골랐어요');
        await page.getByRole('button', { name: '휴가 확정', exact: true }).click();
        await next();
      });
      await test.step('진행률을 바꾸고 튜토리얼 종료', async () => {
        await page.locator('.task-row[data-task-id="demo-1"] .task-progress').click();
        await page.getByRole('button', { name: '100%', exact: true }).click();
        await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
        await next();
        await card.getByRole('button', { name: '자유롭게 체험하기', exact: true }).click();
        await expect(card).toHaveCount(0);
        await expect(page.getByRole('button', { name: '처음부터 체험하기', exact: true })).toBeVisible();
      });
      expect(errors).toEqual([]);
      expect(api).toEqual([]);
    },
  );
}

test(
  '모바일 터치로 튜토리얼 업무·카테고리 이동, 위쪽 복귀와 날짜 보존',
  { tag: '@scenario-C320' },
  async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    try {
      await page.goto(test.info().project.use.baseURL! + '/demo');
      await page.getByLabel('체험 코스').selectOption('schedule');
      await page.getByRole('button', { name: '체험 시작', exact: true }).tap();
      await expect(page.getByRole('region', { name: '체험 튜토리얼' })).toContainText('업무의 순서를 바꿔보세요');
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
      await drag(
        page,
        page.getByRole('button', { name: '방향 정리 업무 순서 이동', exact: true }),
        page.locator('.task-row[data-task-id="demo-1"]'),
        'bottom',
        true,
      );
      await page.getByRole('button', { name: '다음 단계', exact: true }).tap();
      await expect(page.getByRole('region', { name: '체험 튜토리얼' })).toContainText('카테고리도 통째로 옮겨요');
      await drag(
        page,
        page.getByRole('button', { name: '기획 카테고리 순서 이동', exact: true }),
        page.locator('.task-group[data-category-id="build"] .group-label'),
        'bottom',
        true,
      );
      await expect(page.locator('.task-group').nth(1)).toHaveAttribute('data-category-id', 'plan');
      await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).tap();
      await expect(page.getByRole('region', { name: '체험 튜토리얼' })).toHaveCount(0);
      await drag(
        page,
        page.getByRole('button', { name: '기획 카테고리 순서 이동', exact: true }),
        page.locator('.task-group[data-category-id="build"] .group-label'),
        'top',
        true,
      );
      await expect(page.locator('.task-group').first()).toHaveAttribute('data-category-id', 'plan');
      expect(await dates()).toEqual(before);
    } finally {
      await context.close();
    }
  },
);
