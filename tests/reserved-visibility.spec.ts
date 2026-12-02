import { test, expect } from './scheduleFixtures';
import { state, write } from './rangeTestHelpers';
import { reservedVisibilityBoard } from './reservedVisibilityFixture';

for (const overlap of [false, true])
  test(
    `비워두기: 중단 후 재개하는 담당자 행만 표시·그룹 전환·미리보기·취소·저장·되돌리기 ${overlap}`,
    { tag: '@scenario-C176' },
    async ({ page, request }, info) => {
      const initial = await write(request, reservedVisibilityBoard(overlap));
      await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
      await page.setViewportSize({ width: 1920, height: 1000 });
      await page.goto('/workspace/schedule-test');
      const interrupted = page.locator('.task-row[data-task-id="resumed"] .reserved-cell');
      await expect(page.locator('.reserved-cell')).toHaveCount(1);
      await expect(interrupted).toHaveAttribute('data-person', 'a');
      await expect(interrupted).toHaveAttribute('data-date', '2026-09-09');
      await expect(interrupted).toHaveAttribute('data-end', '2026-09-11');
      await expect(page.locator('.reserved-chip')).toHaveCount(8);
      await page.screenshot({ path: info.outputPath('only-interrupted-task.png') });
      await page.getByLabel('업무 그룹', { exact: true }).selectOption('people');
      await expect(page.locator('.reserved-cell')).toHaveCount(1);
      await expect(page.locator('.task-row[data-group-person="a"] .reserved-cell')).toHaveCount(1);
      await expect(page.locator('.task-row[data-group-person="b"] .reserved-cell')).toHaveCount(0);
      await page.getByLabel('업무 그룹', { exact: true }).selectOption('timeline');
      const edit = async () => {
        await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
        await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
        await page.getByRole('button', { name: '2026-09-09 비워 두기 수정', exact: true }).click();
        await page.getByLabel('비워둘 시작일').fill('2026-09-16');
        await page.getByLabel('비워둘 종료일').fill('2026-09-17');
        // Moving this break pushes 'after' across the separate reservation on Sep 21.
        await expect(interrupted).toHaveCount(0);
        await expect(page.locator('.task-row[data-task-id="after"] .reserved-cell')).toHaveAttribute(
          'data-date',
          '2026-09-21',
        );
        await page.getByLabel('비워둘 시작일').fill('2026-10-01');
        await page.getByLabel('비워둘 종료일').fill('2026-10-02');
        await expect(page.locator('.reserved-cell')).toHaveCount(0);
        expect((await state(request)).revision).toBe(initial.revision);
      };
      await edit();
      await page.keyboard.press('Escape');
      await expect(page.locator('.reserved-cell')).toHaveCount(1);
      await edit();
      await page.getByRole('button', { name: '구간 수정', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await expect(page.locator('.reserved-cell')).toHaveCount(0);
      await expect(page.locator('.reserved-chip')).toHaveCount(7);
      await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
      await expect(page.locator('.reserved-cell')).toHaveCount(1);
      await expect(page.locator('.reserved-chip')).toHaveCount(8);
      expect((await state(request)).schedule).toEqual(initial.schedule);
      await page.reload();
      await expect(page.locator('.reserved-cell')).toHaveCount(1);
    },
  );
