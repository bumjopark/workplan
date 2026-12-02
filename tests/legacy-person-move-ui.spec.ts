import { test, expect, type Page } from './scheduleFixtures';
import { state, write } from './rangeTestHelpers';
import { auditBoard } from './coreAuditFixtures';
import { personTaskDates } from '../src/types';
import { assertOthersUnchanged, assertSchedule } from './scheduleInvariants';

const otherBars = (page: Page) =>
  page
    .locator('.task-bar:not([data-people="frontend"])')
    .evaluateAll(nodes =>
      nodes
        .map(el => [
          el.getAttribute('data-task-id'),
          el.getAttribute('data-people'),
          el.getAttribute('data-date'),
          (el as HTMLElement).style.left,
          (el as HTMLElement).style.width,
        ])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );

for (const direction of [-1, 1])
  for (const cells of [1, 2])
    test(
      `개인 공간 프론트엔드 ${direction * cells}칸 이동: 미리보기·취소·DB 저장·조회·되돌리기`,
      { tag: '@scenario-C079' },
      async ({ page, request, browser, baseURL }, info) => {
        const seed = auditBoard();
        await write(request, {
          ...seed,
          startDate: '2026-09-14',
          tasks: seed.tasks.map(t => ({ ...t, earliestStart: '2026-09-14' })),
        });
        const before = await state(request);
        await page.clock.setFixedTime(new Date('2026-09-15T12:00:00'));
        await page.goto('/workspace/schedule-test');
        await expect(page.locator('.task-row')).toHaveCount(9);
        const others = await otherBars(page);
        const drag = async () => {
          const bar = page.locator('.task-row[data-task-id="demo-3"] .task-bar[data-people="frontend"]');
          const box = (await bar.boundingBox())!,
            x = box.x + box.width / 2,
            y = box.y + box.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + direction * cells * 42, y, { steps: 12 });
          await expect(page.locator('.timeline')).toHaveClass(/is-dragging/);
          expect(await otherBars(page)).toEqual(others);
          expect((await state(request)).revision).toBe(before.revision);
        };
        await drag();
        await page.keyboard.press('Escape');
        await page.mouse.up();
        expect((await state(request)).data).toEqual(before.data);
        await drag();
        await page.screenshot({ path: info.outputPath('preview.png') });
        await page.mouse.up();
        await expect(page.locator('.sync-status')).toHaveText('저장됨');
        const saved = await state(request);
        expect(saved.schedule['demo-3'].start).toBe(`2026-09-${16 + direction * cells}`);
        if (direction > 0)
          expect(
            personTaskDates(
              saved.data.tasks.find((t: { id: string }) => t.id === 'demo-4')!,
              saved.schedule['demo-4'],
              'frontend',
            ),
          ).toEqual([
            ...['2026-09-16', '2026-09-17'].slice(0, cells),
            ...['2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-28'].slice(cells),
          ]);
        assertSchedule(saved.data, saved.schedule);
        assertOthersUnchanged(before.data, saved.data, ['frontend']);
        await page.reload();
        await expect(page.locator('.task-row')).toHaveCount(9);
        expect(await otherBars(page)).toEqual(others);
        await page.getByRole('button', { name: '공유', exact: true }).click();
        const create = page.getByRole('button', { name: '공유 링크 만들기', exact: true });
        if (await create.isVisible()) await create.click();
        const share = await page.getByLabel('공유 링크', { exact: true }).inputValue();
        await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).last().click();
        const context = await browser.newContext({
          baseURL,
          storageState: { cookies: [], origins: [] },
          viewport: { width: 1440, height: 1000 },
        });
        try {
          const viewer = await context.newPage();
          await viewer.clock.setFixedTime(new Date('2026-09-15T12:00:00'));
          await viewer.goto(share);
          await expect(viewer.getByText('읽기 전용', { exact: true })).toBeVisible();
          await expect(viewer.locator('.task-row[data-task-id="demo-3"] .task-bar')).toHaveAttribute(
            'data-date',
            `2026-09-${16 + direction * cells}`,
          );
          expect(await otherBars(viewer)).toEqual(others);
        } finally {
          await context.close();
        }
        // The quick-undo stack is tab memory; after reload use persisted history.
        await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
        await page.getByRole('button', { name: '변경 내역', exact: true }).click();
        page.once('dialog', d => d.accept());
        await page
          .getByRole('dialog', { name: '변경 내역', exact: true })
          .getByRole('button', { name: '되돌리기', exact: true })
          .click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.locator('.sync-status')).toHaveText('저장됨');
        expect((await state(request)).data).toEqual(before.data);
        expect(await otherBars(page)).toEqual(others);
      },
    );
