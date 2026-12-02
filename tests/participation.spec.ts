import { state, write } from './rangeTestHelpers';
import { expect, test, type Page } from './scheduleFixtures';
import { calculateSchedule, createMovePlan, prepareEdit, setOverlapMode } from '../src/scheduling';
import { normalizeParticipation, withoutAssignment, type Board } from '../src/types';

const fixture = (): Board => ({
  name: '모아 투입일 테스트',
  startDate: '2026-09-07',
  people: [
    { id: 'yu', name: '김하늘', color: '#D5A83C' },
    { id: 'dong', name: '이도윤', color: '#AA79D9' },
    { id: 'beom', name: '최지우', color: '#5B8DEF' },
  ],
  categories: [{ id: 'c', name: '공통 업무' }],
  tasks: [
    {
      id: 'shared',
      title: 'DB 재설계',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['yu', 'dong'],
      duration: 3,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'next',
      title: '최지우 다음 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['beom'],
      duration: 2,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'following',
      title: '김하늘 다음 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['yu'],
      duration: 4,
      earliestStart: '',
      notes: '',
    },
  ],
  leaves: [],
  holidays: [],
  isExample: false,
});
const partial = () => {
  const data = fixture();
  data.tasks[0].assigneeIds.push('beom');
  data.tasks[0].participation = [{ personId: 'beom', startDay: 2, days: 1 }];
  return data;
};
const row = (page: Page, id = 'shared') => page.locator(`.task-row[data-task-id="${id}"]`).first();
async function save(page: Page) {
  await page.getByRole('button', { name: '배정 변경', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
}

test.beforeEach(async ({ page, request }) => {
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
  await write(request, fixture());
});

test(
  '막대에서 김하늘·이도윤 3일에 최지우 1일 추가, 날짜·색상·새로고침·CSV 확인',
  { tag: '@scenario-C112' },
  async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/workspace/schedule-test');
    await row(page).locator('.task-bar').first().click();
    await page.getByRole('button', { name: '인원·투입일수', exact: true }).click();
    await page.getByRole('checkbox', { name: '최지우', exact: true }).check();
    await page.getByLabel('최지우 투입 일수').fill('1');
    await page.getByLabel('최지우 참여 시작').selectOption('2');
    await expect(page.getByLabel('최지우 참여 시작').locator('option:checked')).toHaveText('2일차 · 9.08');
    await expect(page.getByLabel('김하늘 투입 일수')).toHaveValue('3');
    await expect(page.getByLabel('이도윤 투입 일수')).toHaveValue('3');
    await page.screenshot({ path: test.info().outputPath('moa-participation-editor.png') });
    await save(page);
    const saved = await state(request);
    expect(saved.schedule.shared.personDates).toEqual({
      yu: ['2026-09-07', '2026-09-08', '2026-09-09'],
      dong: ['2026-09-07', '2026-09-08', '2026-09-09'],
      beom: ['2026-09-08'],
    });
    // The added person's one day interrupts only that date; their work before
    // joining the shared task remains on 9/7 instead of leaving a new idle day.
    expect(saved.schedule.next.dates).toEqual(['2026-09-07', '2026-09-09']);
    expect(saved.schedule.following.start).toBe('2026-09-10');
    expect(saved.schedule).toEqual(calculateSchedule(saved.data));
    await expect(row(page).locator('.task-bar')).toHaveCount(3);
    await expect(row(page).locator('.task-bar[data-people="yu"]')).toHaveText('김하늘 · 3일');
    await expect(row(page).locator('.task-bar[data-people="dong"]')).toHaveText('이도윤 · 3일');
    await expect(row(page).locator('.task-bar[data-people*="beom"]')).toHaveCount(1);
    await expect(row(page).locator('.task-bar[data-people*="beom"]')).toHaveAttribute('data-date', '2026-09-08');
    await expect(row(page).locator('.task-assignment-button')).toHaveAttribute(
      'title',
      /김하늘 3일 · 이도윤 3일 · 최지우 1일/,
    );
    await page.reload();
    await row(page).locator('.task-assignment-button').click();
    await expect(page.getByLabel('최지우 투입 일수')).toHaveValue('1');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '내보내기', exact: true }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /일정 CSV 다운로드/ }).click();
    const stream = await (await download).createReadStream();
    let csv = '';
    for await (const chunk of stream!) csv += chunk.toString();
    expect(csv).toContain('최지우: 2026-09-08');
    expect(errors).toEqual([]);
  },
);

test('담당자별 보기에서 최지우 참여일만 한 칸 표시', { tag: '@scenario-C113' }, async ({ page, request }) => {
  await write(request, partial());
  await page.goto('/workspace/schedule-test');
  await page.getByLabel('업무 그룹').selectOption('people');
  const group = page.locator('.task-group').filter({ has: page.getByRole('button', { name: /^최지우\s/ }) });
  const item = group.locator('.task-row[data-task-id="shared"]');
  await expect(item.locator('.task-duration')).toHaveText('1일');
  await expect(item.locator('.task-bar')).toHaveCount(1);
  await expect(item.locator('.task-bar')).toHaveAttribute('data-people', 'beom');
  await expect(item.locator('.task-bar')).toHaveAttribute('data-date', '2026-09-08');
});

test(
  '김하늘 기간을 줄이거나 해제해도 이도윤 3일과 최지우 하루는 유지',
  { tag: '@scenario-C114' },
  async ({ page, request }) => {
    await write(request, partial());
    await page.goto('/workspace/schedule-test');
    await row(page).locator('.task-bar[data-people="yu"]').click();
    const before = await state(request);
    await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect(row(page).locator('.task-duration')).toHaveText('4일');
    for (let days = 3; days >= 1; days--) {
      await page.getByRole('button', { name: '기간 하루 줄이기' }).click();
      await expect(page.locator('.schedule-quick-controls strong')).toHaveText(`${days}투입 근무일`);
    }
    let saved = await state(request);
    expect(saved.schedule.shared.personDates!.yu).toEqual(['2026-09-07']);
    expect(saved.schedule.shared.personDates!.dong).toEqual(before.schedule.shared.personDates!.dong);
    expect(saved.schedule.shared.personDates!.beom).toEqual(['2026-09-08']);
    await expect(row(page).locator('.task-duration')).toHaveText('3일');
    await page.getByRole('button', { name: '배정 해제', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    saved = await state(request);
    expect(saved.data.tasks[0].assigneeIds).toEqual(['dong', 'beom']);
    expect(saved.schedule.shared.personDates!.dong).toEqual(before.schedule.shared.personDates!.dong);
    expect(saved.schedule.shared.personDates!.beom).toEqual(['2026-09-08']);
    expect(saved.schedule.following.start).toBe('2026-09-11'); // The gap retained during shortening remains intentional.
  },
);

for (const overlap of [false, true])
  test(
    `김하늘 10일을 좌우로 드래그해도 이도윤·최지우 날짜 보존 (${overlap ? '겹침' : '자동'})`,
    { tag: '@scenario-C115' },
    async ({ page, request }) => {
      const data = partial();
      data.allowOverlap = overlap;
      data.tasks[0].duration = 10;
      const original = await write(request, data);
      await page.goto('/workspace/schedule-test');
      for (const delta of [2, -1]) {
        const box = (await row(page).locator('.task-bar').first().boundingBox())!;
        await page.mouse.move(box.x + 12, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + 12 + delta * 42, box.y + box.height / 2, { steps: 10 });
        await expect(page.locator('.drag-instruction')).not.toContainText('배치할 수 없어요');
        const preview = await row(page).getAttribute('data-start');
        await page.mouse.up();
        await expect(page.locator('.drag-instruction')).not.toBeVisible();
        const saved = await state(request);
        expect(saved.schedule.shared.start).toBe(preview);
        expect(saved.schedule.shared.personDates!.beom).toEqual(original.schedule.shared.personDates!.beom);
        expect(saved.schedule.shared.personDates!.dong).toEqual(original.schedule.shared.personDates!.dong);
        expect(saved.schedule).toEqual(calculateSchedule(saved.data));
      }
    },
  );

test('휴일·휴가·분할·모드 전환·인원 변경 결과가 서버와 일치하고 자동 모드는 겹치지 않음', async ({ request }) => {
  let data = partial();
  data.tasks[0].duration = 10;
  data.leaves = [{ id: 'l', personId: 'beom', start: '2026-09-09', end: '2026-09-10', label: '휴가' }];
  data.holidays = [{ date: '2026-09-15', name: '휴무' }];
  const verify = async () => {
    const saved = await write(request, data);
    expect(saved.schedule).toEqual(calculateSchedule(data));
    if (!data.allowOverlap)
      for (const person of data.people) {
        const occupied: string[] = data.tasks
          .filter(t => t.assigneeIds.includes(person.id))
          .flatMap(t => saved.schedule[t.id]?.personDates?.[person.id] ?? saved.schedule[t.id]?.dates ?? []);
        expect(new Set(occupied).size).toBe(occupied.length);
      }
  };
  await verify();
  data = createMovePlan(data, 'shared')('2026-09-11');
  await verify();
  data = setOverlapMode(data, true);
  await verify();
  data = createMovePlan(data, 'shared')('2026-09-07');
  await verify();
  data = setOverlapMode(data, false);
  await verify();
  data = prepareEdit(data, {
    ...data,
    tasks: data.tasks.map(t => (t.id === 'shared' ? normalizeParticipation({ ...t, assigneeIds: ['yu', 'dong'] }) : t)),
  });
  await verify();
  data = prepareEdit(data, { ...data, tasks: data.tasks.map(t => (t.id === 'shared' ? withoutAssignment(t) : t)) });
  await verify();
});

test('모바일에서 인원별 투입일과 참여일 입력 후 저장', { tag: '@scenario-C116' }, async ({ page, request }) => {
  await write(request, partial());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/workspace/schedule-test');
  await row(page).locator('.task-assignment-button').click();
  const popup = page.getByRole('dialog');
  const box = (await popup.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  await page.getByLabel('최지우 참여 시작').selectOption('3');
  await page.screenshot({ path: test.info().outputPath('moa-participation-mobile.png') });
  await save(page);
  expect((await state(request)).schedule.shared.personDates!.beom).toEqual(['2026-09-09']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('부분 참여자 오른쪽 이동은 참여 시작 전으로 당기지 않고 빈 참여일을 채움', async ({ request }) => {
  const data = partial();
  const moved = createMovePlan(data, 'shared')('2026-09-09');
  const saved = await write(request, moved);
  expect(saved.schedule.shared.dates).toEqual(['2026-09-09', '2026-09-10', '2026-09-11']);
  expect(saved.schedule.shared.personDates!.beom).toEqual(['2026-09-10']);
  expect(saved.schedule.next.dates).toEqual(['2026-09-08', '2026-09-09']);
  expect(saved.schedule).toEqual(calculateSchedule(moved));
});

test(
  '3일·3일·1일 막대는 같은 행에서 같은 높이로 표시되고 하루만 이동',
  { tag: '@scenario-C117' },
  async ({ page, request }) => {
    const data = partial();
    data.tasks[0].participation![0].startDay = 3;
    await write(request, data);
    await page.goto('/workspace/schedule-test');
    const item = row(page);
    const main = item.locator('.task-bar[data-people="yu"]');
    const small = item.locator('.task-bar[data-people="beom"]');
    const normal = row(page, 'following').locator('.task-bar').first();
    await expect(main).toHaveText('김하늘 · 3일');
    await expect(small).toHaveText('최지우');
    const mainBox = (await main.boundingBox())!,
      smallBox = (await small.boundingBox())!,
      normalBox = (await normal.boundingBox())!,
      rowBox = (await item.boundingBox())!;
    expect(mainBox.width).toBe(120);
    expect(smallBox.width).toBe(36);
    expect(smallBox.x - mainBox.x).toBe(84);
    expect(mainBox.height).toBeLessThan(normalBox.height);
    expect(smallBox.height).toBe(mainBox.height);
    expect(smallBox.y).toBeGreaterThanOrEqual(mainBox.y + mainBox.height + 3);
    expect(smallBox.y + smallBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
    await page.screenshot({
      path: test.info().outputPath('moa-task-bars-desktop.png'),
      clip: { x: 0, y: 0, width: 1400, height: 460 },
    });
    await small.hover();
    await expect(page.getByRole('tooltip')).toContainText('최지우 · 1일');
    await small.click();
    await expect(page.getByRole('dialog', { name: '일정 조정' })).toBeVisible();
    await expect(page.locator('.schedule-quick-controls')).toContainText('1투입 근무일');
    await page.keyboard.press('Escape');
    const before = await state(request);
    await page.mouse.move(smallBox.x + 12, smallBox.y + 6);
    await page.mouse.down();
    await page.mouse.move(smallBox.x + 12 + 84, smallBox.y + 6, { steps: 10 });
    await expect(item).toHaveAttribute('data-start', '2026-09-07');
    await expect(item.locator('.task-bar[data-people="beom"]')).toHaveAttribute('data-date', '2026-09-11');
    const original = await item
      .locator('.task-original-outline')
      .evaluateAll(es =>
        es.map(e => ({ lane: e.getAttribute('data-lane'), height: e.getBoundingClientRect().height })),
      );
    expect(original).toEqual([{ lane: '2', height: 10 }]);
    expect((await state(request)).revision).toBe(before.revision);
    await page.mouse.up();
    await expect(page.locator('.drag-instruction')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.schedule.shared.personDates!.beom).toEqual(['2026-09-11']);
    expect(saved.schedule.shared.personDates!.yu).toEqual(before.schedule.shared.personDates!.yu);
    expect(saved.schedule.shared.personDates!.dong).toEqual(before.schedule.shared.personDates!.dong);
    expect(saved.schedule).toEqual(calculateSchedule(saved.data));
    await page.reload();
    await expect(row(page).locator('.task-bar[data-people="yu"]')).toHaveCount(1);
  },
);

test(
  '부분 참여 6명은 날짜가 같아도 개별 줄을 사용하고 행 안에 표시',
  { tag: '@scenario-C118' },
  async ({ page, request }) => {
    const data = partial();
    data.tasks[0].duration = 5;
    data.people.push(
      { id: 'd', name: '참여자 D', color: '#43A58F' },
      { id: 'e', name: '참여자 E', color: '#E57C83' },
      { id: 'f', name: '참여자 F', color: '#DE924F' },
    );
    data.tasks[0].assigneeIds.push('d', 'e', 'f');
    data.tasks[0].participation = [
      { personId: 'beom', startDay: 2, days: 2 },
      { personId: 'd', startDay: 3, days: 2 },
      { personId: 'e', startDay: 5, days: 1 },
      { personId: 'f', startDay: 5, days: 1 },
    ];
    await write(request, data);
    await page.goto('/workspace/schedule-test');
    const item = row(page);
    await expect(item.locator('.task-bar')).toHaveCount(6);
    await expect(item.locator('.task-bar[data-people="beom"]')).toHaveAttribute('data-lane', '2');
    await expect(item.locator('.task-bar[data-people="d"]')).toHaveAttribute('data-lane', '3');
    await expect(item.locator('.task-bar[data-people="e"]')).toHaveAttribute('data-lane', '4');
    await expect(item.locator('.task-bar[data-people="f"]')).toHaveAttribute('data-lane', '5');
    const box = (await item.boundingBox())!;
    for (const bar of await item.locator('.task-bar').all()) {
      const b = (await bar.boundingBox())!;
      expect(b.y + b.height).toBeLessThanOrEqual(box.y + box.height);
    }
    expect((await state(request)).schedule.shared.personDates!.e).toEqual(['2026-09-11']);
  },
);

test(
  '휴일로 나뉜 개별 막대와 모바일 축소 화면이 날짜에 맞게 정렬',
  { tag: '@scenario-C119' },
  async ({ page, request }) => {
    const data = partial();
    data.tasks[0].duration = 4;
    data.holidays = [{ date: '2026-09-08', name: '휴무' }];
    await write(request, data);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/workspace/schedule-test');
    await page.getByLabel('시간 눈금').selectOption('26');
    await expect(row(page).locator('.task-bar[data-people="yu"]')).toHaveCount(2);
    const small = row(page).locator('.task-bar[data-people="beom"]');
    await expect(small).toHaveAttribute('data-date', '2026-09-09');
    await expect(small).toHaveText('1일');
    await small.scrollIntoViewIfNeeded();
    const smallBox = (await small.boundingBox())!,
      rowBox = (await row(page).boundingBox())!;
    expect(smallBox.width).toBe(20);
    expect(smallBox.y + smallBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
    await page.screenshot({ path: test.info().outputPath('moa-task-bars-mobile.png') });
    await small.click();
    await expect(page.getByRole('dialog', { name: '일정 조정' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  },
);
