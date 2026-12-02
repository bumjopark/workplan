import { expect, test } from './scheduleFixtures';
import { auditBoard } from './coreAuditFixtures';
import { calculateSchedule, independentTask, shiftWeekdays } from '../src/scheduling';
import { personTaskDates } from '../src/types';
import { assertMovePreservesOthers, assertSchedule } from './scheduleInvariants';
import { assignPeople, selectRange, state, write } from './rangeTestHelpers';

for (const offset of [-1, 0, 2])
  for (const mode of ['date-form', 'person-form', 'range'] as const) {
    test(
      `시작일 입력·날짜 범위 이동은 다른 업무를 당기지 않음: ${mode}, 기간 ${offset}`,
      { tag: '@scenario-C028' },
      async ({ page, request }, info) => {
        const data = mode === 'person-form' ? independentTask(auditBoard(), 'demo-4') : auditBoard();
        const before = await write(request, data);
        await page.clock.setFixedTime(new Date('2026-09-17T12:00:00'));
        await page.setViewportSize({ width: 1920, height: 1000 });
        await page.goto('/workspace/schedule-test');
        const id = mode === 'date-form' ? 'demo-3' : 'demo-4',
          person = mode === 'date-form' ? 'frontend' : 'backend';
        const days = (mode === 'date-form' ? 4 : 5) + offset,
          date = mode === 'date-form' ? '2026-10-20' : '2026-09-18';
        const row = page.locator(`.task-row[data-task-id="${id}"]`);
        await expect(row.locator(`.task-bar[data-people="${person}"]`).first()).toBeVisible();
        const otherBars = () =>
          page
            .locator(`.task-bar:not([data-task-id="${id}"][data-people="${person}"])`)
            .evaluateAll(nodes =>
              nodes.map(el => [
                el.getAttribute('data-task-id'),
                el.getAttribute('data-people'),
                el.getAttribute('data-date'),
                (el as HTMLElement).style.left,
                (el as HTMLElement).style.width,
              ]),
            );
        const unchanged = await otherBars();
        if (mode === 'range') {
          await selectRange(page, id, date, shiftWeekdays(date, days - 1));
          await assignPeople(page, ['백엔드']);
        } else {
          await row.locator('.task-assignment-button').click();
          if (mode === 'date-form') {
            await page.getByLabel('작업 기간 (근무일)', { exact: true }).fill(String(days));
            await page.locator('.assignment-advanced summary').click();
            await page.getByLabel('시작일', { exact: true }).fill(date);
          } else {
            await page.getByLabel('백엔드 투입 일수', { exact: true }).fill(String(days));
            await page.getByLabel('백엔드 참여 시작', { exact: true }).fill(date);
          }
          await page.getByRole('button', { name: '배정 변경', exact: true }).click();
          await expect(page.getByRole('dialog')).toHaveCount(0);
        }
        await expect(page.locator('.sync-status')).toHaveText('저장됨');
        const saved = await state(request);
        expect(
          personTaskDates(
            saved.data.tasks.find(t => t.id === id)!,
            saved.schedule[id],
            person,
          ),
        ).toEqual(Array.from({ length: days }, (_, i) => shiftWeekdays(date, i)));
        assertMovePreservesOthers(before.data, saved.data, id, [person]);
        assertSchedule(saved.data, saved.schedule);
        expect(await otherBars()).toEqual(unchanged);
        await row.locator(`.task-bar[data-people="${person}"]`).first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath('date-entry-saved.png') });
        await page.reload();
        await expect(row.locator(`.task-bar[data-people="${person}"]`).first()).toHaveAttribute('data-date', date);
        expect(await otherBars()).toEqual(unchanged);
        await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
        await page.getByRole('button', { name: '변경 내역', exact: true }).click();
        page.once('dialog', d => d.accept());
        await page.getByRole('button', { name: '되돌리기', exact: true }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        const restored = await state(request);
        expect(restored.data).toEqual(before.data);
        expect(restored.schedule).toEqual(calculateSchedule(before.data));
      },
    );
  }
