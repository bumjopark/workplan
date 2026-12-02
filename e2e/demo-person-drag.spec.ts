import { snapshot } from '../tests/coreBrowserAudit';
import { expect, test, type Page } from '@playwright/test';
import { calculateSchedule, shiftWeekdays } from '../src/scheduling';
import { personTaskDates, type Board } from '../src/types';
import { assertOthersUnchanged, assertSchedule } from '../tests/scheduleInvariants';

const moveWorkDate = (board: Board, from: string, steps: number) => {
  let date = from;
  for (let i = 0; i < Math.abs(steps); i++) {
    do {
      date = shiftWeekdays(date, Math.sign(steps));
    } while (board.holidays.some(h => h.date === date));
  }
  return date;
};
const visibleCells = (from: string, to: string) => {
  let n = 0;
  for (let d = from; d < to; d = shiftWeekdays(d, 1)) n++;
  return n;
};

// Check every segment on the screen as well as the exported schedule. The bug
// crossed from a later personal task back into an earlier, still joint task.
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

for (const person of ['frontend', 'backend'])
  for (const cells of [1, 2])
    test(
      `체험 오른쪽 ${cells}근무일 ${person}: 뒤 업무가 빈자리를 채우고 이후 일정 유지`,
      { tag: '@scenario-C048' },
      async ({ page }, info) => {
        const errors: string[] = [],
          api: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('request', request => {
          if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url());
        });
        await page.clock.setFixedTime(new Date('2026-09-17T12:00:00'));
        await page.goto('/demo');
        await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
        const before = await snapshot(page),
          initial = calculateSchedule(before);
        const id = person === 'frontend' ? 'demo-3' : 'demo-4',
          next = person === 'frontend' ? 'demo-4' : 'demo-5';
        const start = personTaskDates(
          before.tasks.find(t => t.id === id)!,
          initial[id],
          person,
        )[0];
        const bar = page.locator(`.task-bar[data-task-id="${id}"][data-people="${person}"]`).first();
        await bar.scrollIntoViewIfNeeded();
        const box = (await bar.boundingBox())!;
        const x = box.x + 12,
          y = box.y + box.height / 2;
        const peerBars = () =>
          page
            .locator(`.task-bar:not([data-people="${person}"])`)
            .evaluateAll(nodes =>
              nodes.map(el => [
                el.getAttribute('data-task-id'),
                el.getAttribute('data-people'),
                el.getAttribute('data-date'),
                (el as HTMLElement).style.left,
                (el as HTMLElement).style.width,
              ]),
            );
        const peers = await peerBars();
        const drag = async () => {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + visibleCells(start, moveWorkDate(before, start, cells)) * 42, y, { steps: 12 });
          await expect(page.locator('.timeline')).toHaveClass(/is-dragging/);
          await page.screenshot({ path: info.outputPath('right-move-preview.png') });
          await expect(
            page.locator(`.task-bar[data-task-id="${next}"][data-people="${person}"]`).first(),
          ).toHaveAttribute('data-date', start);
          expect(await peerBars()).toEqual(peers);
        };
        await drag();
        await page.keyboard.press('Escape');
        await page.mouse.up();
        expect(await snapshot(page)).toEqual(before);
        await drag();
        await page.mouse.up();
        const after = await snapshot(page),
          final = calculateSchedule(after);
        const oldNext = personTaskDates(
          before.tasks.find(t => t.id === next)!,
          initial[next],
          person,
        );
        expect(
          personTaskDates(
            after.tasks.find(t => t.id === next)!,
            final[next],
            person,
          ),
        ).toEqual([
          ...Array.from({ length: cells }, (_, i) => moveWorkDate(before, start, i)),
          ...oldNext.slice(cells),
        ]);
        for (const task of before.tasks)
          if (task.id !== id && task.id !== next)
            expect(
              personTaskDates(
                after.tasks.find(t => t.id === task.id)!,
                final[task.id],
                person,
              ),
            ).toEqual(personTaskDates(task, initial[task.id], person));
        assertSchedule(after);
        assertOthersUnchanged(before, after, [person]);
        expect(await peerBars()).toEqual(peers);
        await page.screenshot({ path: info.outputPath('right-move-saved.png') });
        await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
        expect(await snapshot(page)).toEqual(before);
        expect(errors).toEqual([]);
        expect(api).toEqual([]);
      },
    );

for (const cells of [1, 2])
  test(
    `첫 체험에서 프론트엔드 9/16–21을 왼쪽 ${cells}칸 이동해도 다른 두 사람은 유지`,
    { tag: '@scenario-C079' },
    async ({ page }, info) => {
      const api: string[] = [],
        errors: string[] = [];
      page.on('request', r => {
        if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
      });
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.setFixedTime(new Date('2026-09-15T12:00:00'));
      await page.goto('/demo');
      await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
      const before = await snapshot(page),
        others = await otherBars(page);
      const bar = page.locator('.task-row[data-task-id="demo-3"] .task-bar[data-people="frontend"]');
      await expect(bar).toHaveAttribute('data-date', '2026-09-16');
      await expect(bar).toHaveAccessibleName(/9\.21/);
      const box = (await bar.boundingBox())!,
        x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      expect(await bar.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x, y })).toBe(true);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - cells * 42, y, { steps: 12 });
      await expect(page.locator('.timeline')).toHaveClass(/is-dragging/);
      await page.screenshot({ path: info.outputPath('preview.png') });
      expect.soft(await otherBars(page), '선택하지 않은 사람의 미리보기 날짜와 막대 길이').toEqual(others);
      await page.mouse.up();
      const after = await snapshot(page),
        schedule = calculateSchedule(after);
      await info.attach('before-after', {
        body: JSON.stringify({ before, after, schedule }, null, 2),
        contentType: 'application/json',
      });
      expect(
        personTaskDates(
          after.tasks.find(t => t.id === 'demo-3')!,
          schedule['demo-3'],
          'frontend',
        )[0],
      ).toBe(`2026-09-${16 - cells}`);
      assertSchedule(after);
      assertOthersUnchanged(before, after, ['frontend']);
      expect(await otherBars(page)).toEqual(others);
      await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
      expect(await snapshot(page)).toEqual(before);
      expect(await otherBars(page)).toEqual(others);
      expect(api).toEqual([]);
      expect(errors).toEqual([]);
    },
  );

for (const cells of [1, 2, 4])
  test(
    `첫 체험에서 백엔드 9/22의 5일 막대를 왼쪽 ${cells}칸: 뒤 업무 날짜 유지`,
    { tag: '@scenario-C079' },
    async ({ page }, info) => {
      const api: string[] = [],
        errors: string[] = [];
      page.on('request', r => {
        if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
      });
      page.on('pageerror', e => errors.push(e.message));
      await page.clock.setFixedTime(new Date('2026-09-17T12:00:00'));
      await page.goto('/demo');
      await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
      const before = await snapshot(page),
        initial = calculateSchedule(before);
      const remainingBars = () =>
        page
          .locator('.task-bar:not([data-task-id="demo-4"][data-people="backend"])')
          .evaluateAll(nodes =>
            nodes.map(el => [
              el.getAttribute('data-task-id'),
              el.getAttribute('data-people'),
              el.getAttribute('data-date'),
              (el as HTMLElement).style.left,
              (el as HTMLElement).style.width,
            ]),
          );
      const others = await remainingBars();
      const bar = page.locator('.task-row[data-task-id="demo-4"] .task-bar[data-people="backend"]').first();
      await expect(bar).toHaveAttribute('data-date', '2026-09-22');
      expect(personTaskDates(before.tasks[4], initial['demo-4'], 'backend')).toHaveLength(5);
      await expect(page.locator('.task-row[data-task-id="demo-4"] .task-bar[data-people="backend"]')).toHaveCount(2);
      const box = (await bar.boundingBox())!,
        x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - cells * 42, y, { steps: 12 });
      await expect(page.locator('.timeline')).toHaveClass(/is-dragging/);
      await expect(page.locator('.drag-instruction')).toContainText('다른 업무 0개 조정');
      await expect(page.locator('.task-row.preview-shifted')).toHaveCount(1);
      await expect(page.locator('.task-row.preview-shifted')).toHaveAttribute('data-task-id', 'demo-4');
      await page.screenshot({ path: info.outputPath('backend-preview.png') });
      expect.soft(await remainingBars(), '미리보기에서도 다른 업무는 같은 담당자까지 유지').toEqual(others);
      await page.mouse.up();
      const after = await snapshot(page),
        schedule = calculateSchedule(after);
      await info.attach('backend-before-after', {
        body: JSON.stringify({ before, after, initial, schedule }, null, 2),
        contentType: 'application/json',
      });
      expect(personTaskDates(after.tasks[4], schedule['demo-4'], 'backend')[0]).toBe(
        shiftWeekdays('2026-09-22', -cells),
      );
      for (const task of before.tasks)
        for (const person of task.assigneeIds) {
          if (task.id === 'demo-4' && person === 'backend') continue;
          expect
            .soft(
              personTaskDates(
                after.tasks.find(t => t.id === task.id)!,
                schedule[task.id],
                person,
              ),
              `${task.id}/${person}`,
            )
            .toEqual(personTaskDates(task, initial[task.id], person));
        }
      assertSchedule(after);
      expect.soft(await remainingBars()).toEqual(others);
      await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
      expect(await snapshot(page)).toEqual(before);
      expect(api).toEqual([]);
      expect(errors).toEqual([]);
    },
  );

test('체험 전체 미루기: 0·1·2일의 초록 경계와 실제 일정 일치', { tag: '@scenario-C029' }, async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-09-17T12:00:00'));
  await page.goto('/demo');
  await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
  const before = await snapshot(page),
    initial = calculateSchedule(before);
  await page.getByRole('button', { name: '담당자 일정 조정', exact: true }).click();
  const people = page.getByRole('group', { name: '조정할 담당자', exact: true });
  for (const person of before.people)
    await people
      .getByRole('checkbox', { name: `${person.name} 일정 조정`, exact: true })
      .setChecked(person.id === 'backend');
  await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
  const point = async (date: string) => {
    const cell = page.locator(`.days button[data-date="${date}"]`);
    await cell.scrollIntoViewIfNeeded();
    const box = (await cell.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const start = await point('2026-09-22');
  await page.mouse.click(start.x, start.y);
  for (const cells of [0, 1, 2]) {
    const date = moveWorkDate(before, '2026-09-22', cells),
      columns = visibleCells('2026-09-22', date),
      target = await point(date);
    await page.mouse.move(target.x, target.y, { steps: 8 });
    const selection = page.locator('.person-selection-column');
    await expect(selection).toHaveAttribute('data-end', date);
    const geometry = await selection.evaluate(el => ({
      width: el.getBoundingClientRect().width,
      first: parseFloat(getComputedStyle(el, '::before').left),
      last: parseFloat(getComputedStyle(el, '::after').left),
    }));
    expect(geometry.width).toBe(columns * 42);
    expect(geometry.last - geometry.first).toBe(columns * 42);
    await expect(page.locator('.day.is-person-selected')).toHaveCount(columns);
    await expect(page.locator('.person-adjust-guide')).toContainText(`${cells}업무일 뒤로`);
    await expect(
      page.locator('.task-row[data-task-id="demo-4"] .task-bar[data-people="backend"]').first(),
    ).toHaveAttribute('data-date', date);
    await page.screenshot({ path: info.outputPath(`demo-shift-${cells}.png`) });
  }
  const target = await point(moveWorkDate(before, '2026-09-22', 2));
  await page.mouse.click(target.x, target.y);
  await page.getByRole('button', { name: '전체 미루기 확정', exact: true }).click();
  const after = await snapshot(page),
    schedule = calculateSchedule(after);
  for (const task of before.tasks) {
    const dates = personTaskDates(task, initial[task.id], 'backend');
    expect(
      personTaskDates(
        after.tasks.find(t => t.id === task.id)!,
        schedule[task.id],
        'backend',
      ),
    ).toEqual(dates.map(date => (date < '2026-09-22' ? date : moveWorkDate(before, date, 2))));
  }
  assertOthersUnchanged(before, after, ['backend']);
  assertSchedule(after);
  await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
  expect(await snapshot(page)).toEqual(before);
});

test(
  '저장 직후 다시 막대를 옮겨도 저장 알림이 이동 안내·취소 버튼을 가리지 않음',
  { tag: '@scenario-C209' },
  async ({ page }, info) => {
    await page.clock.setFixedTime(new Date('2026-09-17T12:00:00'));
    await page.goto('/demo');
    await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
    await page.locator('.task-row[data-task-id="demo-1"] .task-progress').click();
    await page.getByRole('button', { name: '100%', exact: true }).click();
    await page.getByRole('button', { name: '진행률 저장', exact: true }).click();
    await expect(page.locator('.toast')).toBeVisible();
    const bar = page.locator('.task-row[data-task-id="demo-4"] .task-bar[data-people="backend"]').first();
    const box = (await bar.boundingBox())!,
      x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 42, y, { steps: 8 });
    await expect(page.locator('.drag-instruction')).toBeVisible();
    // Previous success feedback must yield to the current gesture, including
    // tutorial headers that would otherwise cover a toast moved to the top.
    await expect(page.locator('.toast')).not.toBeVisible();
    const cancel = page.getByRole('button', { name: '이동 취소', exact: true });
    expect(
      await cancel.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath('save-notice-and-drag.png') });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(bar).toHaveAttribute('data-date', '2026-09-22');
  },
);
