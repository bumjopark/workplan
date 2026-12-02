import { test, expect } from '@playwright/test';
import { snapshot } from '../tests/coreBrowserAudit';
import { assertOthersUnchanged, assertSchedule } from '../tests/scheduleInvariants';
import { calculateSchedule } from '../src/scheduling';
import { writeFileSync } from 'node:fs';

for (const zoom of [42, 26])
  for (const cells of [1, 2])
    test(
      `휴대폰 실제 터치로 ${zoom}px 눈금 ${cells}칸 이동·취소·되돌리기`,
      { tag: '@scenario-C317' },
      async ({ browser, browserName, baseURL }, info) => {
        test.skip(browserName !== 'chromium', 'CDP touch injection');
        const context = await browser.newContext({
          baseURL,
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
        });
        try {
          const page = await context.newPage(),
            errors: string[] = [];
          page.on('pageerror', e => errors.push(e.message));
          await page.clock.setFixedTime(new Date('2026-09-15T12:00:00'));
          await page.goto('/demo');
          await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).tap();
          await page.getByLabel('시간 눈금').selectOption(String(zoom));
          const before = await snapshot(page),
            client = await context.newCDPSession(page);
          const finishTouch = async (type: 'touchEnd' | 'touchCancel') => {
            await client.send('Input.dispatchTouchEvent', { type, touchPoints: [] });
            // Chromium suppresses the tap immediately following a rapidly injected
            // drag, also on a plain HTML button with no app code. Separate gestures
            // by 500ms; this models lifting and repositioning a finger, not a save wait.
            await page.waitForTimeout(500);
          };
          // Widen the calendar through its actual touch separator so two 42px days
          // fit between the edge-scroll zones even on a 390px screen.
          const separator = page.getByRole('separator', { name: '업무 영역 너비 조절' });
          const handle = (await separator.boundingBox())!,
            width = Number(await separator.getAttribute('aria-valuenow'));
          const hx = handle.x + handle.width / 2,
            hy = handle.y + 28;
          await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: hx, y: hy }] });
          for (let i = 1; i <= 6; i++)
            await client.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [{ x: hx + ((200 - width) * i) / 6, y: hy }],
            });
          await finishTouch('touchEnd');
          await expect(separator).toHaveAttribute('aria-valuenow', '200');
          const bar = page.locator('.task-row[data-task-id="demo-3"] .task-bar[data-people="frontend"]').first();
          const grab = async () => {
            await bar.scrollIntoViewIfNeeded();
            const fixed = await page
              .locator('.sticky-info')
              .first()
              .evaluate(el => el.getBoundingClientRect().width);
            let box = (await bar.boundingBox())!;
            // Keep both endpoints outside the 35px edge-scroll zones. Scrolling the
            // calendar while dragging legitimately changes the number of crossed days.
            const grip = Math.min(14, box.width / 2),
              target = fixed + 50 + cells * zoom;
            expect(target).toBeLessThan(390 - 35);
            await page.locator('.timeline').evaluate(
              (el, delta) => {
                el.scrollLeft += delta;
              },
              box.x + grip - target,
            );
            box = (await bar.boundingBox())!;
            const x = box.x + grip,
              y = box.y + box.height / 2;
            expect(await bar.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x, y })).toBe(
              true,
            );
            await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            for (let i = 1; i <= 6; i++)
              await client.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x: x - (cells * zoom * i) / 6, y }],
              });
            await expect(page.locator('.timeline')).toHaveClass(/is-dragging/);
          };
          await grab();
          await finishTouch('touchCancel');
          await expect(page.locator('.timeline')).not.toHaveClass(/is-dragging/);
          expect(await snapshot(page)).toEqual(before);
          await grab();
          await finishTouch('touchEnd');
          await expect(page.locator('.timeline')).not.toHaveClass(/is-dragging/);
          const after = await snapshot(page);
          assertSchedule(after);
          assertOthersUnchanged(before, after, ['frontend']);
          expect(calculateSchedule(after)['demo-3'].start).toBe(`2026-09-${16 - cells}`);
          await page.screenshot({ path: info.outputPath('touch-result.png') });
          await page.evaluate(() => {
            const events: unknown[] = [];
            (window as any).__coreTouchEvents = events;
            for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click'])
              document.addEventListener(
                type,
                event => {
                  const target = (event.target as Element).closest('button');
                  const record = {
                    type,
                    time: performance.now(),
                    target: target?.getAttribute('aria-label') ?? target?.textContent,
                    prevented: event.defaultPrevented,
                  };
                  events.push(record);
                  queueMicrotask(() => {
                    record.prevented = event.defaultPrevented;
                  });
                },
                { capture: true, passive: true },
              );
          });
          try {
            const undo = page.getByRole('button', { name: '내 변경 되돌리기', exact: true });
            await expect(undo).toBeEnabled();
            const button = (await undo.boundingBox())!;
            const point = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
            expect(await undo.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point)).toBe(true);
            await undo.tap();
            // Observe completion before a mouse-driven export reads the board.
            await expect(undo).toBeDisabled();
            expect(await snapshot(page)).toEqual(before);
          } finally {
            writeFileSync(
              info.outputPath('undo-events.json'),
              JSON.stringify(await page.evaluate(() => (window as any).__coreTouchEvents), null, 2),
            );
          }
          expect(errors).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
        } finally {
          await context.close();
        }
      },
    );
