import { snapshot } from '../tests/coreBrowserAudit';
import { expect, test, type Page } from '@playwright/test';
import { calculateSchedule } from '../src/scheduling';
import type { Board } from '../src/types';

async function restore(page: Page, board: Board) {
  await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
  await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'dates.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(board)) });
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
const cases = [
  ['윤일', '2028-02-28', '2028-02-29', '2028-03-01'],
  ['서머타임 시작', '2026-03-06', '2026-03-09', '2026-03-10'],
  ['서머타임 종료', '2026-10-30', '2026-11-02', '2026-11-03'],
  ['세기 경계', '2099-12-31', '2100-01-01', '2100-01-04'],
];
for (const zone of ['Asia/Seoul', 'America/New_York', 'Pacific/Kiritimati']) {
  test.describe(zone, () => {
    test.use({ timezoneId: zone });
    for (const [label, start, next, end] of cases)
      test(
        `${label}: 날짜 이동·미리보기·취소·인력·문서·되돌리기`,
        { tag: '@scenario-C198' },
        async ({ page }, info) => {
          test.setTimeout(90000);
          const errors: string[] = [],
            calls: string[] = [];
          page.on('pageerror', error => errors.push(error.message));
          page.on('request', request => {
            if (new URL(request.url()).pathname.startsWith('/api/')) calls.push(request.url());
          });
          await page.clock.setFixedTime(new Date(`${start}T02:00:00Z`));
          await page.goto('/demo');
          await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
          const task = { code: '', type: '기타', categoryId: 'c', earliestStart: '', notes: '', duration: 2 };
          const board: Board = {
            name: `${label} 검증`,
            startDate: start,
            people: [
              { id: 'p', name: '민수', color: '#5B8DEF' },
              { id: 'q', name: '지연', color: '#43A58F' },
            ],
            categories: [{ id: 'c', name: '실행' }],
            tasks: [
              { ...task, id: 'a', title: '먼저 할 일', assigneeIds: ['p'] },
              { ...task, id: 'b', title: '빈칸을 채울 일', duration: 1, assigneeIds: ['p'] },
              { ...task, id: 'other', title: '다른 사람의 일', assigneeIds: ['q'] },
            ],
            leaves: [],
            holidays: [],
            isExample: false,
          };
          await restore(page, board);
          const bars = (id: string) => page.locator(`.task-bar[data-task-id="${id}"]`);
          await expect(bars('a')).toHaveAttribute('data-date', start);
          const drag = async () => {
            await bars('a').evaluate(element => element.scrollIntoView({ inline: 'center', block: 'nearest' }));
            const box = (await bars('a').boundingBox())!;
            expect(box.x + 54).toBeLessThan(1300); // avoid invoking deliberate edge auto-scroll
            await page.mouse.move(box.x + 12, box.y + box.height / 2);
            await page.mouse.down();
            await page.mouse.move(box.x + 54, box.y + box.height / 2, { steps: 12 });
          };
          await drag();
          await expect(bars('a')).toHaveAttribute('data-date', next);
          await expect(bars('b')).toHaveAttribute('data-date', start);
          await expect(bars('other')).toHaveAttribute('data-date', start);
          await page.keyboard.press('Escape');
          await page.mouse.up();
          expect(await snapshot(page)).toEqual(board);
          await drag();
          await page.mouse.up();
          const moved = await snapshot(page),
            dates = calculateSchedule(moved);
          expect(dates.a.dates).toEqual([next, end]);
          expect(dates.b.dates).toEqual([start]);
          expect(dates.other.dates).toEqual([start, next]);
          await page.screenshot({ path: info.outputPath('schedule.png') });
          await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
          await page.getByLabel('하루 근무 시간', { exact: true }).fill('7.5');
          for (const title of ['먼저 할 일', '빈칸을 채울 일'])
            await page.getByLabel(`${title} 민수 투입률`, { exact: true }).fill('50');
          await page.getByRole('button', { name: '투입량 저장', exact: true }).click();
          await expect(
            page.getByRole('button', { name: `민수 ${next} 3.75시간 배정, 7.5시간 가능`, exact: true }),
          ).toBeVisible();
          await page.screenshot({ path: info.outputPath('workload.png') });
          await page.getByLabel('인력·공수 단위').selectOption('monthly');
          // Hand-calculated 3.75 hours per day: one day .023, two .047, three .070 M/M.
          for (const month of [...new Set([start, next, end].map(date => date.slice(0, 7)))]) {
            const count = [start, next, end].filter(date => date.startsWith(month)).length;
            await expect(page.locator(`[data-workload-id="p"] [data-column="${month}"]`)).toHaveText(
              { 1: '0.023', 2: '0.047', 3: '0.070' }[count]!,
            );
          }
          await page.screenshot({ path: info.outputPath('effort.png') });
          await page.getByRole('tab', { name: 'WBS', exact: true }).click();
          await expect(page.getByRole('button', { name: '먼저 할 일 시작일', exact: true })).toHaveText(next);
          await expect(page.locator('.wbs-table [data-task-id="a"]')).toContainText(end);
          await page.screenshot({ path: info.outputPath('wbs.png') });
          await page.getByRole('tab', { name: '일정', exact: true }).click();
          expect(calculateSchedule(await snapshot(page))).toEqual(dates);
          await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click(); // ratios
          await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click(); // drag
          expect(await snapshot(page)).toEqual(board);
          expect(errors).toEqual([]);
          expect(calls).toEqual([]);
        },
      );
  });
}
