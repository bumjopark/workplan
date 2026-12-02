import { expect, test, type Page } from './scheduleFixtures';
import { writeFile } from 'node:fs/promises';
import { calculateSchedule, createMovePlan, unavailableReason, scopeTask } from '../src/scheduling';
import { timelineDays } from '../src/calendar';
import { assertMovePreservesOthers, assertOthersUnchanged, assertSchedule } from './scheduleInvariants';
import { fixture, state, write, row, selectRange, assignPeople } from './rangeTestHelpers';

const dates = timelineDays('2026-09-01', '2026-09-11');
async function visualSchedule(page: Page, saved: any, zoom: number) {
  const actual = await page.locator('.task-row').evaluateAll(
    (rows, zoom) =>
      rows.map(row => ({
        id: row.getAttribute('data-task-id')!,
        start: row.getAttribute('data-start'),
        end: row.getAttribute('data-end'),
        bars: [...row.querySelectorAll<HTMLElement>('.task-bar')].map(e => ({
          person: e.dataset.people!,
          start: e.dataset.date!,
          left: parseFloat(e.style.left),
          width: parseFloat(e.style.width),
          label: e.getAttribute('aria-label'),
          count: Math.round((parseFloat(e.style.width) + 6) / zoom),
        })),
      })),
    zoom,
  );
  for (const item of actual) {
    const scheduled = saved.schedule[item.id];
    expect(item.start, item.id).toBe(scheduled?.start ?? '');
    expect(item.end, item.id).toBe(scheduled?.end ?? '');
    for (const bar of item.bars) {
      expect(bar.left, `${item.id}: bar left`).toBe(dates.indexOf(bar.start) * zoom + 3);
      expect(bar.width, `${item.id}: bar width`).toBe(bar.count * zoom - 6);
      expect(bar.label).toContain(`${bar.count}일 참여`);
    }
    const task = saved.data.tasks.find((t: any) => t.id === item.id);
    for (const person of task.assigneeIds) {
      const represented = item.bars
        .filter(b => b.person === person)
        .flatMap(b => dates.slice(dates.indexOf(b.start), dates.indexOf(b.start) + b.count));
      const expected = (scheduled?.personDates?.[person] ?? scheduled?.dates ?? []).filter((d: string) =>
        dates.includes(d),
      );
      expect(represented, `${item.id} ${person} visible days`).toEqual(expected);
    }
  }
}

for (const profile of [
  { name: '자동', overlap: false, zoom: 42 },
  { name: '겹침', overlap: true, zoom: 42 },
  { name: '축소', overlap: false, zoom: 26 },
  { name: '초기 공동 배정', overlap: false, zoom: 42 },
])
  test(`실제 화면 연속 조작 ${profile.name}: 휴무·휴가·개별 드래그·배정·되돌리기 혼합`, async ({
    page,
    request,
  }, info) => {
    test.setTimeout(240000);
    await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
    await page.setViewportSize({ width: 1920, height: 1000 });
    const data = fixture();
    data.allowOverlap = profile.overlap;
    if (profile.name === '초기 공동 배정') {
      data.tasks.unshift({
        ...data.tasks[1],
        id: 'shared-start',
        title: '처음 공동 업무',
        assigneeIds: ['a', 'b', 'c'],
        duration: 2,
      });
      data.tasks.push({
        ...data.tasks[1],
        id: 'shared-finish',
        title: '마지막 공동 업무',
        assigneeIds: ['a', 'b', 'c'],
        duration: 3,
      });
    }
    await write(request, data);
    await page.goto('/workspace/schedule-test');
    await page.getByLabel('시간 눈금').selectOption(String(profile.zoom));
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    let checks = 0,
      previews = 0;
    const trace: any[] = [];
    const frames: { label: string; file: string }[] = [];
    const capture = async (label: string) => {
      const file = `frame-${String(frames.length).padStart(3, '0')}.png`;
      await page.screenshot({ path: info.outputPath(file) });
      frames.push({ label, file });
    };
    const check = async (label: string) => {
      trace.push(label);
      const saved = await state(request);
      assertSchedule(saved.data, saved.schedule);
      await visualSchedule(page, saved, profile.zoom);
      if (++checks % 5 === 0) {
        await page.reload();
        await page.getByLabel('시간 눈금').selectOption(String(profile.zoom));
        await visualSchedule(page, saved, profile.zoom);
      }
      expect(errors).toEqual([]);
      await capture(label);
      return saved;
    };
    const calendarX = async (date: string) => {
      const index = dates.indexOf(date);
      await page.locator('.timeline').evaluate(
        (e, { index, zoom }) => {
          e.scrollLeft = Math.max(0, index * zoom - 180);
        },
        { index, zoom: profile.zoom },
      );
    };
    const holiday = async (date: string, enable: boolean) => {
      await calendarX(date);
      await page.getByRole('button', { name: `${date} ${enable ? '업무일' : '휴일'} 설정`, exact: true }).click();
      await page.getByRole('button', { name: enable ? /^휴일/ : /^업무일/ }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await check(`휴무 ${date} ${enable}`);
    };
    const vacation = async (date: string, name: string, enable: boolean) => {
      const before = await state(request);
      await calendarX(date);
      await page.locator(`.vacation-day[data-date="${date}"]`).click();
      await page.getByRole('checkbox', { name: new RegExp(name) }).setChecked(enable);
      await page.getByRole('button', { name: '적용', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      const after = await check(`휴가 ${name} ${date} ${enable}`);
      assertOthersUnchanged(before.data, after.data, [before.data.people.find((p: any) => p.name === name)!.id]);
    };
    const range = async (id: string, from: string, to: string, names: string[]) => {
      const before = await state(request);
      await selectRange(page, id, from, to, profile.zoom);
      await assignPeople(page, names);
      const after = await check(`범위 ${id} ${from} ${to} ${names}`);
      assertOthersUnchanged(
        before.data,
        after.data,
        before.data.people.filter((p: any) => names.includes(p.name)).map((p: any) => p.id),
      );
    };
    const quick = async (id: string, person: string, button: string) => {
      const before = await state(request);
      const bar = row(page, id).locator(`.task-bar[data-people="${person}"]`).first();
      await bar.scrollIntoViewIfNeeded();
      await bar.click();
      await page.getByRole('button', { name: button, exact: true }).click();
      if (button === '배정 해제') await expect(page.getByRole('dialog')).not.toBeVisible();
      else await expect(page.getByRole('button', { name: button, exact: true })).toBeEnabled();
      await page.keyboard.press('Escape');
      const after = await check(`${button} ${id} ${person}`);
      assertOthersUnchanged(before.data, after.data, [person]);
    };
    const move = async (id: string, person: string, target: string) => {
      const before = await state(request),
        task = before.data.tasks.find((t: any) => t.id === id),
        source = before.schedule[id].personDates?.[person]?.[0] ?? before.schedule[id].start;
      const delta = dates.indexOf(target) - dates.indexOf(source);
      const bar = row(page, id).locator(`.task-bar[data-people="${person}"]`).first();
      await bar.scrollIntoViewIfNeeded();
      const first = (await bar.boundingBox())!,
        grip = Math.min(first.width / 2, profile.zoom * 4);
      await page.locator('.timeline').evaluate(
        (e, { index, targetIndex, zoom, grip }) => {
          e.scrollLeft = Math.max(0, Math.min(index * zoom + grip - 250, targetIndex * zoom));
        },
        { index: dates.indexOf(source), targetIndex: dates.indexOf(target), zoom: profile.zoom, grip },
      );
      const box = (await bar.boundingBox())!,
        x = box.x + grip,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      const offsets = [...new Set([Math.trunc(delta / 2), delta])];
      for (const offset of offsets) {
        if (!offset) continue;
        const date = dates[dates.indexOf(source) + offset];
        await page.mouse.move(x + offset * profile.zoom, y, { steps: 8 });
        const invalid = unavailableReason(before.data, scopeTask(task!, [person]), date);
        const preview = invalid ? before.data : createMovePlan(before.data, id, [person])(date);
        await visualSchedule(page, { data: preview, schedule: calculateSchedule(preview) }, profile.zoom);
        if (!invalid) assertMovePreservesOthers(before.data, preview, id, [person]);
        await capture(`미리보기 ${id}/${person} ${date}${invalid ? ' 거절' : ''}`);
        expect((await state(request)).revision).toBe(before.revision);
        previews++;
      }
      const response = page.waitForResponse(r => r.url().includes('/api/state') && r.request().method() === 'PUT');
      await page.mouse.up();
      expect((await response).ok()).toBeTruthy();
      await expect(page.locator('.drag-instruction')).not.toBeVisible();
      const after = await check(`이동 ${person} ${target}`);
      assertMovePreservesOthers(before.data, after.data, id, [person]);
    };
    try {
      await page.getByRole('button', { name: '업무 추가', exact: true }).first().click();
      await page.getByRole('button', { name: '여러 개 붙여넣기' }).click();
      await page.getByLabel('업무 목록 (한 줄에 하나)').fill('추가 업무 1\n추가 업무 2\n추가 업무 3');
      await page.getByRole('button', { name: '3개 업무 추가', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await check('일괄 생성');
      for (let round = 0; round < 3; round++) {
        await range('pending', '2026-09-07', '2026-09-11', ['김하늘', '이도윤']);
        await holiday('2026-09-08', true);
        await vacation('2026-09-10', '김하늘', true);
        await vacation('2026-09-09', '최지우', true);
        await range('pending', '2026-09-09', '2026-09-11', ['최지우']);
        await move('pending', 'a', '2026-09-14');
        await quick('pending', 'a', '기간 하루 늘리기');
        await move('pending', 'c', '2026-09-01');
        await holiday('2026-09-08', false);
        await vacation('2026-09-10', '김하늘', false);
        await vacation('2026-09-09', '최지우', false);
        await move('pending', 'b', '2026-09-09');
        await range('pending', '2026-09-16', '2026-09-18', ['최지우']);
        await quick('pending', 'c', '배정 해제');
        await range('pending', '2026-09-18', '2026-09-18', ['최지우']);
        const before = await state(request);
        await holiday('2026-09-15', true);
        await holiday('2026-09-15', false);
        expect((await state(request)).schedule).toEqual(before.schedule);
        await quick('pending', 'a', '기간 하루 줄이기');
        const old = await state(request);
        await page.getByRole('checkbox', { name: '겹치기 허용', exact: true }).setChecked(!old.data.allowOverlap);
        await expect(page.getByRole('checkbox', { name: '겹치기 허용', exact: true })).toBeEnabled();
        await check('겹침 전환');
        await page
          .getByRole('checkbox', { name: '겹치기 허용', exact: true })
          .setChecked(old.data.allowOverlap ?? false);
        await expect(page.getByRole('checkbox', { name: '겹치기 허용', exact: true })).toBeEnabled();
        await check('겹침 복구');
        expect((await state(request)).schedule).toEqual(old.schedule);
        const undoBefore = await state(request);
        await quick('pending', 'a', '기간 하루 늘리기');
        await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
        await page.getByRole('button', { name: '변경 내역', exact: true }).click();
        page.once('dialog', d => d.accept());
        await page.getByRole('button', { name: '되돌리기', exact: true }).click();
        await expect(page.getByRole('dialog')).not.toBeVisible();
        await check('화면에서 되돌리기');
        expect((await state(request)).schedule).toEqual(undoBefore.schedule);
      }
      await page.screenshot({ path: info.outputPath('sequence-final.png') });
      await writeFile(
        info.outputPath('coverage.json'),
        JSON.stringify({
          profile: profile.name,
          savedScreenChecks: checks,
          previewScreenChecks: previews,
          trace,
          frames,
        }),
      );
    } catch (error) {
      await writeFile(
        info.outputPath('sequence-failure.json'),
        JSON.stringify({ profile, checks, previews, trace, state: await state(request), errors }, null, 2),
      );
      throw error;
    }
  });
