import { expect, test } from './scheduleFixtures';
import { writeFile } from 'node:fs/promises';
import { assertSchedule, assertOthersUnchanged } from './scheduleInvariants';
import { fixture, state, write, row, selectRange, assignPeople } from './rangeTestHelpers';

for (const overlap of [false, true])
  test(`실제 화면 혼합: 비워 두기·일괄 이동·휴무·휴가·개별 배정 ${overlap}`, async ({ page, request }, info) => {
    test.setTimeout(180000);
    let b = fixture();
    b.allowOverlap = overlap;
    await write(request, b);
    await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.goto('/workspace/schedule-test');
    let checks = 0;
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const check = async () => {
      const saved = await state(request);
      assertSchedule(saved.data, saved.schedule);
      const days = await page
        .locator('.days button')
        .evaluateAll(es => es.map(e => e.getAttribute('aria-label')!.slice(0, 10)));
      const rows = await page.locator('.task-row').evaluateAll(es =>
        es.map(e => ({
          id: e.getAttribute('data-task-id')!,
          bars: [...e.querySelectorAll<HTMLElement>('.task-bar')].map(b => ({
            person: b.dataset.people!,
            date: b.dataset.date!,
            count: Math.round((parseFloat(b.style.width) + 6) / 42),
          })),
        })),
      );
      for (const item of rows)
        for (const person of saved.data.tasks.find((t: any) => t.id === item.id)!.assigneeIds) {
          const actual = item.bars
            .filter(b => b.person === person)
            .flatMap(b => days.slice(days.indexOf(b.date), days.indexOf(b.date) + b.count));
          expect(actual).toEqual(
            (saved.schedule[item.id]?.personDates?.[person] ?? saved.schedule[item.id]?.dates ?? []).filter(
              (d: string) => days.includes(d),
            ),
          );
        }
      expect(errors).toEqual([]);
      checks++;
      return saved;
    };
    const calendar = async (_date: string) => {
      await page.locator('.timeline').evaluate(e => {
        e.scrollLeft = 0;
      });
    };
    const holiday = async (on: boolean) => {
      await calendar('2026-09-08');
      await page.getByRole('button', { name: `2026-09-08 ${on ? '업무일' : '휴일'} 설정`, exact: true }).click();
      await page.getByRole('button', { name: on ? /^휴일/ : /^업무일/ }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await check();
    };
    const leave = async (on: boolean) => {
      await calendar('2026-09-10');
      await page.locator('.vacation-day[data-date="2026-09-10"]').click();
      await page.getByRole('checkbox', { name: /최지우/ }).setChecked(on);
      await page.getByRole('button', { name: '적용', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await check();
    };
    for (let round = 0; round < 2; round++) {
      await selectRange(page, 'pending', '2026-09-07', '2026-09-11');
      await assignPeople(page, ['김하늘', '최지우']);
      await check();
      await page.getByRole('button', { name: '담당자 일정 조정' }).click();
      await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
      await page.getByLabel('비워둘 시작일').fill('2026-09-09');
      await page.getByLabel('비워둘 종료일').fill('2026-09-11');
      await page.getByRole('button', { name: '비워 두기 저장' }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await check();
      await holiday(true);
      await leave(true);
      const before = await state(request);
      await page.getByRole('button', { name: '담당자 일정 조정' }).click();
      await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
      await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
      await page.getByLabel('미룰 업무일 수').fill('2');
      await page.getByRole('button', { name: '전체 미루기 적용' }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      let saved = await check();
      assertOthersUnchanged(before.data, saved.data, ['a']);
      expect(saved.data.reservedTimes).toEqual(before.data.reservedTimes);
      await selectRange(page, 'pending', '2026-09-18', '2026-09-21');
      await assignPeople(page, ['김하늘']);
      await check();
      const bar = row(page).locator('.task-bar[data-people="a"]').first();
      await bar.scrollIntoViewIfNeeded();
      await bar.click();
      await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
      await expect(page.getByRole('button', { name: '기간 하루 늘리기' })).toBeEnabled();
      await page.keyboard.press('Escape');
      await check();
      await holiday(false);
      await leave(false);
      await page.getByRole('button', { name: '담당자 일정 조정' }).click();
      await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
      await page.getByRole('button', { name: '2026-09-09 비워 두기 해제' }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await check();
      await page.reload();
      await page.locator('.task-row').first().waitFor();
      await check();
    }
    await page.screenshot({ path: info.outputPath('mixed-final.png') });
    await writeFile(info.outputPath('coverage.json'), JSON.stringify({ overlap, savedScreenChecks: checks, errors }));
  });
