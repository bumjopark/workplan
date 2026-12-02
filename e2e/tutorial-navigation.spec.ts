import { expect, test } from '@playwright/test';
import { highlighted, uncovered } from './tutorialTestHelpers';
import { addDays } from '../src/types';

const ids = [
  'welcome',
  'task-order',
  'category-order',
  'bar-move',
  'open-adjust',
  'shift-people',
  'shift-dates',
  'open-leave',
  'leave-dates',
  'progress',
  'finish',
];
for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  test(
    `모든 단계 앞뒤 이동·강조 범위·담당자 유지·재체험 ${viewport.width}x${viewport.height}`,
    { tag: '@scenario-C304' },
    async ({ page }) => {
      test.setTimeout(60000);
      await page.setViewportSize(viewport);
      await page.goto('/demo');
      await page.getByLabel('체험 코스').selectOption('schedule');
      const card = page.getByRole('region', { name: '체험 튜토리얼' });
      const next = () => page.getByRole('button', { name: '다음 단계', exact: true }).click();
      const prev = () => page.getByRole('button', { name: '이전 단계', exact: true }).click();
      const step = (id: string) => expect(card).toHaveAttribute('data-step', id);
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
      await expect(page.getByRole('button', { name: '이전 단계', exact: true })).toBeDisabled();
      // Read both controls in one layout frame; font loading can move the entire bar between calls.
      await expect
        .poll(() =>
          page.locator('.tutorial-navigation').evaluate(nav => {
            const buttons = nav.querySelectorAll('button');
            const left = buttons[0].getBoundingClientRect(),
              right = buttons[1].getBoundingClientRect();
            return (
              right.left > left.right && Math.abs((right.top + right.bottom) / 2 - (left.top + left.bottom) / 2) < 1
            );
          }),
        )
        .toBe(true);
      await expect(page.getByRole('button', { name: /이 단계 넘|이 단계 건너/ })).toHaveCount(0);
      await next();
      await step('task-order');
      await next();
      await step('category-order');
      await uncovered(page, page.locator('.timeline'));
      await highlighted(page, page.getByRole('button', { name: '기획 카테고리 순서 이동', exact: true }), true);
      await next();
      await step('bar-move');
      await uncovered(page, page.locator('.timeline'));
      await next();
      await step('open-adjust');
      await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
      await expect(card.locator('.tutorial-complete')).toBeVisible();
      await step('open-adjust');
      await next();
      await step('shift-people');
      await page.getByRole('checkbox', { name: '프론트엔드 일정 조정', exact: true }).check();
      await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
      await expect(card.locator('.tutorial-complete')).toBeVisible();
      await step('shift-people');
      await uncovered(page, page.getByRole('group', { name: '조정할 담당자', exact: true }));
      await next();
      await step('shift-dates');
      for (const name of ['디자인', '프론트엔드'])
        await expect(page.getByRole('checkbox', { name: `${name} 일정 조정`, exact: true })).toBeChecked();
      await uncovered(page, page.locator('.person-adjust-toolbar'));
      await uncovered(page, page.locator('.timeline'));
      const start = (await page.locator('.task-row[data-task-id="demo-0"]').getAttribute('data-start'))!;
      await page.locator(`.days [data-date="${start}"]`).click();
      await page.locator(`.days [data-date="${addDays(start, 1)}"]`).click();
      await expect(page.locator('.person-adjust-toolbar')).toHaveAttribute('data-phase', 'review');
      await highlighted(page, page.getByRole('button', { name: '전체 미루기 확정', exact: true }), true);
      await uncovered(page, page.locator('.person-adjust-guide'));
      await uncovered(page, page.locator('.person-adjust-toolbar'));
      await prev();
      await step('shift-people');
      await expect(page.getByRole('checkbox', { name: '프론트엔드 일정 조정', exact: true })).toBeChecked();
      await next();
      await step('shift-dates');
      await expect(page.locator('.person-adjust-toolbar')).toHaveAttribute('data-phase', 'review');
      await page.getByRole('button', { name: '전체 미루기 확정', exact: true }).click();
      await expect(card.locator('.tutorial-complete')).toBeVisible();
      const savedDates = await dates();
      await next();
      await step('open-leave');
      await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
      await expect(card.locator('.tutorial-complete')).toBeVisible();
      await step('open-leave');
      await next();
      await step('leave-dates');
      await uncovered(page, page.locator('.person-adjust-toolbar'));
      await uncovered(page, page.locator('.timeline'));
      await next();
      await step('progress');
      await page.locator('.task-row[data-task-id="demo-1"] .task-progress').click();
      await uncovered(page, page.getByRole('dialog', { name: '진행률 수정' }));
      await prev();
      await step('leave-dates');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.locator('.person-adjust-toolbar')).toHaveAttribute('data-mode', 'leave');
      await next();
      await page.getByLabel('업무 그룹').selectOption('people');
      await page.getByLabel('업무 검색').fill('없는 업무');
      await page.getByLabel('시간 눈금').selectOption('60');
      await next();
      await step('finish');
      await expect(page.getByLabel('업무 그룹')).toHaveValue('timeline');
      await expect(page.getByLabel('업무 검색')).toHaveValue('');
      await expect(page.getByLabel('시간 눈금')).toHaveValue('42');
      // Every visited step must stay put when returning, including steps with already-completed controls.
      for (let i = ids.length - 2; i >= 0; i--) {
        await prev();
        await step(ids[i]);
      }
      for (let i = 1; i < ids.length; i++) {
        await next();
        await step(ids[i]);
        await expect(page.getByRole('button', { name: '이전 단계', exact: true })).toBeInViewport();
        await expect
          .poll(() =>
            page
              .locator('.tutorial-pointer')
              .evaluateAll(nodes => nodes.every(n => (n as SVGPathElement).getTotalLength() <= 200)),
          )
          .toBe(true);
        await page.screenshot({ path: test.info().outputPath(`${String(i + 1).padStart(2, '0')}-${ids[i]}.png`) });
      }
      expect(await dates()).toEqual(savedDates);
      await page.getByRole('button', { name: '체험 마치기', exact: true }).click();
      await expect(card).toHaveCount(0);
      expect(await dates()).toEqual(savedDates);
    },
  );
}
