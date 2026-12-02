import { expect, test } from '@playwright/test';
import { createOwnedWorkspace } from '../tests/productHelpers';
import { auditBoard } from '../tests/coreAuditFixtures';

for (const width of [1440, 390])
  test(
    `일정 이동·스크롤·새로고침의 월 표시와 공유 접근성 ${width}`,
    { tag: '@scenario-C199' },
    async ({ page, browser, baseURL }, info) => {
      await page.clock.setFixedTime(new Date('2026-09-17T12:00:00'));
      await page.setViewportSize({ width, height: 900 });
      const created = await createOwnedWorkspace(page.request, '월 표시 검사');
      const board = auditBoard();
      board.tasks = [
        {
          ...board.tasks[0],
          id: 'far',
          title: '10월 업무',
          assigneeIds: ['frontend'],
          duration: 2,
          earliestStart: '2026-10-19',
        },
      ];
      await page.request.put(`/api/state?workspace=${created.workspaceId}`, {
        data: { revision: created.revision, data: board },
      });
      await page.goto(`/workspace/${created.workspaceId}`);
      await page.getByRole('button', { name: '공유', exact: true }).click();
      await page.getByRole('button', { name: '공유 링크 만들기', exact: true }).click();
      const url = await page.getByLabel('공유 링크', { exact: true }).inputValue();
      await page
        .getByRole('dialog', { name: '일정표 공유' })
        .getByRole('button', { name: '닫기', exact: true })
        .click();
      await page.getByRole('button', { name: '10월 업무 일정으로 이동', exact: true }).click();
      const month = page.getByLabel('화면에 보이는 월', { exact: true });
      await expect(month).toContainText('2026년 10월');
      await page.screenshot({ path: info.outputPath('october-jump.png') });
      await page.reload();
      await expect(month).toContainText('2026년 10월');
      await page.getByRole('button', { name: '이전 달', exact: true }).click();
      await expect(month).toContainText('2026년 9월');
      // September remains the timeline's origin even after jumping into October.
      // The arrow must still scroll back when its target equals that origin.
      await page.locator('.timeline').evaluate(e => {
        e.scrollLeft = 30 * 42;
      });
      await expect(month).toContainText('10월');
      await page.getByRole('button', { name: '오늘', exact: true }).click();
      await expect(month).toContainText('2026년 9월');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const viewer = await browser.newContext({ baseURL, viewport: { width, height: 900 } });
      try {
        const other = await viewer.newPage();
        await other.goto(url);
        await other.getByRole('button', { name: '10월 업무 업무 상세 보기', exact: true }).click();
        await expect(other.getByRole('button', { name: '변경 사항 저장' })).toHaveCount(0);
        await expect(other.getByRole('dialog')).toContainText('2026-10-19');
      } finally {
        await viewer.close();
      }
    },
  );

test(
  '기간 축소는 늘릴 때 밀린 뒤 업무를 당기지 않고 새로고침에도 유지',
  { tag: '@scenario-C200' },
  async ({ page }, info) => {
    await page.clock.setFixedTime(new Date('2026-09-17T12:00:00'));
    const created = await createOwnedWorkspace(page.request, '기간 축소 검사'),
      workspace = created.workspaceId;
    const board = auditBoard();
    board.startDate = '2026-09-25';
    board.tasks = ['C 기간 변경', 'B 뒤 업무'].map((title, i) => ({
      ...board.tasks[0],
      id: `task-${i}`,
      title,
      assigneeIds: ['frontend'],
      duration: 2,
      earliestStart: '',
    }));
    await page.request.put(`/api/state?workspace=${workspace}`, { data: { revision: created.revision, data: board } });
    const state = async () => await (await page.request.get(`/api/state?workspace=${workspace}`)).json();
    expect((await state()).schedule['task-1'].dates).toEqual(['2026-09-29', '2026-09-30']);
    await page.goto(`/workspace/${workspace}`);
    await page.getByRole('button', { name: 'C 기간 변경 일정으로 이동' }).click();
    await page.locator('.task-bar[data-task-id="task-0"]').first().click();
    await page.getByLabel('기간 하루 늘리기').click();
    await expect.poll(async () => (await state()).schedule['task-1'].dates).toEqual(['2026-09-30', '2026-10-01']);
    await page.getByLabel('기간 하루 줄이기').click();
    await expect.poll(async () => (await state()).schedule['task-0'].dates).toEqual(['2026-09-25', '2026-09-28']);
    expect((await state()).schedule['task-1'].dates).toEqual(['2026-09-30', '2026-10-01']);
    await page.screenshot({ path: info.outputPath('shorten-preserves-successor.png') });
    await page.reload();
    expect((await state()).schedule['task-1'].dates).toEqual(['2026-09-30', '2026-10-01']);
  },
);

test('체험 일정의 날짜 변경 알림은 임시 반영을 명시', { tag: '@scenario-C201' }, async ({ page }) => {
  await page.goto('/demo');
  await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
  const bar = page.locator('.task-bar[data-task-id="demo-4"][data-people="backend"]').first();
  await bar.scrollIntoViewIfNeeded();
  await bar.click();
  await page.getByLabel('기간 하루 줄이기').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.toast')).toContainText('체험 일정에 반영했어요');
  await expect(page.locator('.toast')).toContainText('새로고침하면 초기화');
  await expect(page.locator('.toast')).not.toContainText('저장했어요');
});
