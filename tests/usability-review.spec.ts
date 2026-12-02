import { state, write } from './rangeTestHelpers';
import { expect, test, type Page } from './scheduleFixtures';
import { calculateSchedule, independentTask } from '../src/scheduling';
import type { Board } from '../src/types';

const fixture = (): Board => ({
  name: '실사용 점검',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '김하늘', color: '#D5A83C' },
    { id: 'b', name: '이도윤', color: '#AA79D9' },
    { id: 'c', name: '최지우', color: '#5B8DEF' },
  ],
  categories: [{ id: 'cat', name: '공통' }],
  tasks: [
    {
      id: 'shared',
      title: 'DB 재설계',
      code: '',
      type: 'BE',
      categoryId: 'cat',
      assigneeIds: ['a', 'b', 'c'],
      duration: 3,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'next',
      title: '최지우 다음 업무',
      code: '',
      type: 'BE',
      categoryId: 'cat',
      assigneeIds: ['c'],
      duration: 3,
      earliestStart: '',
      notes: '',
    },
  ],
  leaves: [],
  holidays: [],
  isExample: false,
});
const row = (page: Page) => page.locator('.task-row[data-task-id="shared"]').first();
const bar = (page: Page, person: string) => row(page).locator(`.task-bar[data-people="${person}"]`).first();
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
});

test(
  '이전 단독 부분 배정도 표시된 투입일을 정확히 늘리고 줄임',
  { tag: '@scenario-C191' },
  async ({ page, request }) => {
    const data = fixture();
    data.tasks[0].assigneeIds = ['c'];
    data.tasks[0].participation = [{ personId: 'c', startDay: 3, days: 1 }];
    await write(request, data);
    await page.goto('/workspace/schedule-test');
    await bar(page, 'c').click();
    await expect(page.locator('.schedule-quick-controls strong')).toHaveText('1투입 근무일');
    await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect(page.locator('.schedule-quick-controls strong')).toHaveText('2투입 근무일');
    let saved = await state(request);
    expect(saved.schedule.shared.personDates!.c).toEqual(['2026-09-09', '2026-09-10']);
    expect(saved.schedule.next.start).toBe('2026-09-11');
    await page.getByRole('button', { name: '기간 하루 줄이기' }).click();
    await expect(page.locator('.schedule-quick-controls strong')).toHaveText('1투입 근무일');
    saved = await state(request);
    expect(saved.schedule.shared.personDates!.c).toEqual(['2026-09-09']);
  },
);

test(
  '배정 입력 중 화면 크기가 바뀌어도 입력을 보존하고 팝업이 화면 안에 유지',
  { tag: '@scenario-C192' },
  async ({ page, request }) => {
    const before = await write(request, independentTask(fixture(), 'shared'));
    await page.goto('/workspace/schedule-test');
    await row(page).locator('.task-assignment-button').click();
    await page.getByLabel('최지우 투입 일수').fill('5');
    await page.setViewportSize({ width: 390, height: 650 });
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByLabel('최지우 투입 일수')).toHaveValue('5');
    // ResizeObserver and WebKit viewport events settle on a later frame.
    await expect
      .poll(async () => {
        const box = (await page.getByRole('dialog').boundingBox())!;
        return box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 650;
      })
      .toBe(true);
    expect((await state(request)).revision).toBe(before.revision);
    await page.getByRole('button', { name: '배정 변경', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).schedule.shared.personDates!.c).toHaveLength(5);
  },
);

test(
  '최대 길이 업무명·담당자명에서도 드래그 저장 성공하고 기록에 대상 인원 표시',
  { tag: '@scenario-C193' },
  async ({ page, request }) => {
    const data = fixture();
    data.tasks[0].title = '업'.repeat(160);
    data.people[2].name = '인'.repeat(40);
    await write(request, independentTask(data, 'shared'));
    await page.goto('/workspace/schedule-test');
    const box = (await bar(page, 'c').boundingBox())!,
      x = box.x + 12,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 84, y, { steps: 12 });
    const saved = page.waitForResponse(r => r.url().includes('/api/state') && r.request().method() === 'PUT');
    await page.mouse.up();
    expect((await saved).ok()).toBeTruthy();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    const result = await state(request);
    expect(result.schedule.shared.personDates!.c[0]).toBe('2026-09-09');
    expect(result.history[0].description).toContain(data.people[2].name);
    expect(result.history[0].description.length).toBeLessThanOrEqual(200);
  },
);

test(
  '독립 배정에서 한 명의 휴가를 추가·취소하면 다른 사람 날짜 보존과 원점 복구',
  { tag: '@scenario-C194' },
  async ({ page, request }) => {
    const before = await write(request, independentTask(fixture(), 'shared'));
    await page.goto('/workspace/schedule-test');
    for (const checked of [true, false]) {
      await page.locator('.vacation-day[data-date="2026-09-08"]').click();
      await page.getByRole('checkbox', { name: /최지우/ }).setChecked(checked);
      await page.getByRole('button', { name: '적용', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      const result = await state(request);
      expect(result.schedule.shared.personDates!.a).toEqual(before.schedule.shared.personDates!.a);
      expect(result.schedule.shared.personDates!.b).toEqual(before.schedule.shared.personDates!.b);
      expect(result.schedule).toEqual(calculateSchedule(result.data));
      if (!checked) expect(result.schedule).toEqual(before.schedule);
    }
  },
);

test(
  '독립 배정 담당자 제거는 남은 두 사람 날짜를 유지하고 단독 업무 이관도 저장',
  { tag: '@scenario-C195' },
  async ({ page, request }) => {
    const before = await write(request, independentTask(fixture(), 'shared'));
    await page.goto('/workspace/schedule-test');
    await page.getByRole('button', { name: '담당자 관리', exact: true }).click();
    await page.getByRole('button', { name: '최지우 삭제', exact: true }).click();
    await page.getByLabel('업무를 넘길 담당자').selectOption('a');
    await page.getByRole('button', { name: '제거 적용', exact: true }).click();
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const result = await state(request);
    expect(result.data.people.map((p: any) => p.id)).toEqual(['a', 'b']);
    expect(result.schedule.shared.personDates).toEqual({
      a: before.schedule.shared.personDates!.a,
      b: before.schedule.shared.personDates!.b,
    });
    expect(result.data.tasks[1].assigneeIds).toEqual(['a']);
    expect(result.schedule).toEqual(calculateSchedule(result.data));
  },
);

test(
  '늦게 도착한 자동 새로고침이 드래그 중 끼어들어 다른 사람 변경을 덮어쓰지 않음',
  { tag: '@scenario-C196' },
  async ({ page, request }) => {
    await write(request, independentTask(fixture(), 'shared'));
    await page.goto('/workspace/schedule-test');
    await row(page).waitFor();
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      const control = window as any;
      window.fetch = async (...args: Parameters<typeof fetch>) => {
        const response = await original(...args);
        if (String(args[0]).startsWith('/api/state?') && (args[1]?.method ?? 'GET') === 'GET') {
          const read = response.json.bind(response);
          response.json = async () => {
            control.reviewStatePending = true;
            await new Promise<void>(resolve => {
              control.reviewReleaseState = resolve;
            });
            return read();
          };
        }
        return response;
      };
    });
    const changed = await state(request);
    changed.data.name = '다른 사람이 바꾼 워크스페이스 이름';
    changed.data.tasks[1].title = '다른 사람이 방금 수정한 업무';
    await write(request, changed.data);
    await page.waitForFunction(() => (window as any).reviewStatePending === true);
    const box = (await bar(page, 'c').boundingBox())!,
      x = box.x + 12,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 84, y, { steps: 12 });
    await expect(page.locator('.drag-instruction')).toBeVisible();
    await page.evaluate(() => (window as any).reviewReleaseState());
    await page.waitForTimeout(150);
    const response = page.waitForResponse(r => r.url().includes('/api/state') && r.request().method() === 'PUT');
    await page.mouse.up();
    expect((await response).status()).toBe(409);
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.data.tasks[1].title).toBe('다른 사람이 방금 수정한 업무');
    expect(saved.schedule.shared.personDates!.c).toEqual(['2026-09-07', '2026-09-08', '2026-09-09']);
  },
);
