import { state, write } from './rangeTestHelpers';
import { expect, test, type Page } from './scheduleFixtures';
import { calculateSchedule, createMovePlan, independentTask, setOverlapMode } from '../src/scheduling';
import type { Board } from '../src/types';

const fixture = (): Board => ({
  name: '인원별 일정',
  startDate: '2026-09-07',
  people: [
    { id: 'yu', name: '김하늘', color: '#D5A83C' },
    { id: 'dong', name: '이도윤', color: '#AA79D9' },
    { id: 'beom', name: '최지우', color: '#5B8DEF' },
    { id: 'other', name: '다른 담당자', color: '#43A58F' },
  ],
  categories: [{ id: 'c', name: '공통' }],
  tasks: [
    {
      id: 'shared',
      title: 'DB 재설계',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['yu', 'dong', 'beom'],
      duration: 3,
      earliestStart: '',
      notes: '메모 보존',
      participation: [{ personId: 'beom', startDay: 3, days: 1 }],
    },
    {
      id: 'next-beom',
      title: '최지우 후속 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['beom'],
      duration: 4,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'next-yu',
      title: '김하늘 후속 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['yu'],
      duration: 2,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'other-work',
      title: '다른 업무',
      code: '',
      type: 'BE',
      categoryId: 'c',
      assigneeIds: ['other'],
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
async function drag(page: Page, person: string, offset: number) {
  const box = (await bar(page, person).boundingBox())!;
  const x = box.x + Math.min(12, box.width / 2),
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + offset * 42, y, { steps: 12 });
}
async function saveDrop(page: Page) {
  await page.mouse.up();
  await expect(page.locator('.drag-instruction')).not.toBeVisible();
}
function noOverlap(saved: any) {
  for (const person of saved.data.people) {
    const dates = saved.data.tasks
      .filter((t: any) => t.assigneeIds.includes(person.id))
      .flatMap((t: any) => saved.schedule[t.id]?.personDates?.[person.id] ?? saved.schedule[t.id]?.dates ?? []);
    expect(new Set(dates).size, person.name).toBe(dates.length);
  }
}

test.beforeEach(async ({ page, request }) => {
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
  await write(request, fixture());
});

test('같은 3일이어도 3명은 각각 색이 다른 세 막대로 표시', { tag: '@scenario-C063' }, async ({ page, request }) => {
  const data = fixture();
  delete data.tasks[0].participation;
  await write(request, data);
  await page.goto('/workspace/schedule-test');
  await expect(row(page).locator('.task-bar')).toHaveCount(3);
  const boxes = [];
  for (const id of ['yu', 'dong', 'beom']) {
    await expect(bar(page, id)).toHaveAttribute('data-date', '2026-09-07');
    const box = (await bar(page, id).boundingBox())!;
    expect(box.width).toBe(120);
    expect(box.height).toBe(10);
    boxes.push(box);
    expect(await bar(page, id).evaluate(e => getComputedStyle(e).backgroundImage)).toBe('none');
  }
  expect(boxes[1].y).toBeGreaterThan(boxes[0].y + boxes[0].height);
  expect(boxes[2].y).toBeGreaterThan(boxes[1].y + boxes[1].height);
  expect(boxes[2].y + boxes[2].height).toBeLessThan(
    (await row(page).boundingBox())!.y + (await row(page).boundingBox())!.height,
  );
  await page.screenshot({
    path: test.info().outputPath('moa-independent-three-bars.png'),
    clip: { x: 0, y: 0, width: 1400, height: 460 },
  });
});

test(
  '최지우 1일만 기간 밖으로 이동, 나머지 두 사람 3일 고정·미리보기·저장·새로고침',
  { tag: '@scenario-C064' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    const before = await state(request);
    await drag(page, 'beom', 3);
    await expect(bar(page, 'beom')).toHaveAttribute('data-date', '2026-09-14');
    await expect(bar(page, 'yu')).toHaveAttribute('data-date', '2026-09-07');
    await expect(bar(page, 'dong')).toHaveAttribute('data-date', '2026-09-07');
    await expect(row(page).locator('.task-bar[data-moving="true"]')).toHaveCount(1);
    await expect(row(page).locator('.task-original-outline')).toHaveCount(1);
    expect((await state(request)).revision).toBe(before.revision);
    await page.screenshot({
      path: test.info().outputPath('moa-independent-drag-preview.png'),
      clip: { x: 0, y: 0, width: 1400, height: 460 },
    });
    await saveDrop(page);
    const saved = await state(request);
    expect(saved.schedule.shared.personDates!.beom).toEqual(['2026-09-14']);
    expect(saved.schedule.shared.personDates!.yu).toEqual(before.schedule.shared.personDates!.yu);
    expect(saved.schedule.shared.personDates!.dong).toEqual(before.schedule.shared.personDates!.dong);
    // Moving the personal day to the right releases September 9 for the next task.
    expect(saved.schedule['next-beom'].dates).toEqual(['2026-09-09', '2026-09-10', '2026-09-11', '2026-09-15']);
    expect(saved.schedule['next-yu']).toEqual(before.schedule['next-yu']);
    expect(saved.schedule['other-work']).toEqual(before.schedule['other-work']);
    expect(saved.schedule).toEqual(calculateSchedule(saved.data));
    noOverlap(saved);
    await page.reload();
    await expect(bar(page, 'beom')).toHaveAttribute('data-date', '2026-09-14');
    await bar(page, 'beom').click();
    await expect(page.getByRole('dialog')).toContainText('최지우');
    await expect(page.locator('.schedule-quick-controls strong')).toHaveText('1투입 근무일');
  },
);

test('기간 +/−와 배정 해제도 클릭한 최지우에게만 적용', { tag: '@scenario-C065' }, async ({ page, request }) => {
  await page.goto('/workspace/schedule-test');
  const before = await state(request);
  await bar(page, 'beom').click();
  await expect(page.locator('.schedule-quick-controls strong')).toHaveText('1투입 근무일');
  await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
  await expect(page.locator('.schedule-quick-controls strong')).toHaveText('2투입 근무일');
  let saved = await state(request);
  expect(saved.schedule.shared.personDates!.beom).toEqual(['2026-09-09', '2026-09-10']);
  expect(saved.schedule.shared.personDates!.yu).toEqual(before.schedule.shared.personDates!.yu);
  expect(saved.schedule.shared.personDates!.dong).toEqual(before.schedule.shared.personDates!.dong);
  await page.getByRole('button', { name: '기간 하루 줄이기' }).click();
  await expect(page.locator('.schedule-quick-controls strong')).toHaveText('1투입 근무일');
  await expect(page.getByRole('button', { name: '기간 하루 줄이기' })).toBeDisabled();
  await page.getByRole('button', { name: '배정 해제', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  saved = await state(request);
  expect(saved.data.tasks[0].assigneeIds).toEqual(['yu', 'dong']);
  expect(saved.data.tasks[0].notes).toBe('메모 보존');
  expect(saved.schedule.shared.personDates!.yu).toEqual(before.schedule.shared.personDates!.yu);
  expect(saved.schedule.shared.personDates!.dong).toEqual(before.schedule.shared.personDates!.dong);
  expect(saved.schedule.shared.personDates!.beom).toBeUndefined();
  noOverlap(saved);
});

test(
  '같은 3일에서 김하늘만 9월 1일로 이동하고 이도윤·최지우 유지',
  { tag: '@scenario-C066' },
  async ({ page, request }) => {
    const data = fixture();
    delete data.tasks[0].participation;
    const before = await write(request, data);
    await page.goto('/workspace/schedule-test');
    await drag(page, 'yu', -4);
    await expect(bar(page, 'yu')).toHaveAttribute('data-date', '2026-09-01');
    await saveDrop(page);
    const saved = await state(request);
    expect(saved.schedule.shared.personDates!.yu).toEqual(['2026-09-01', '2026-09-02', '2026-09-03']);
    expect(saved.schedule.shared.personDates!.dong).toEqual(before.schedule.shared.dates);
    expect(saved.schedule.shared.personDates!.beom).toEqual(before.schedule.shared.dates);
    noOverlap(saved);
  },
);

test('옮기기 버튼·담당자 보기·휴가 차단도 해당 인원 기준', { tag: '@scenario-C067' }, async ({ page, request }) => {
  const data = fixture();
  data.leaves = [
    { id: 'l', personId: 'beom', start: '2026-09-10', end: '2026-09-10', label: '휴가' },
    { id: 'l2', personId: 'yu', start: '2026-09-11', end: '2026-09-11', label: '휴가' },
  ];
  await write(request, data);
  await page.goto('/workspace/schedule-test');
  await page.getByLabel('업무 그룹').selectOption('people');
  const group = page.locator('.task-group').filter({ has: page.getByRole('button', { name: /^최지우\s/ }) });
  const ownBar = group.locator('.task-row[data-task-id="shared"] .task-bar');
  await ownBar.click();
  await page.getByRole('button', { name: '옮기기', exact: true }).click();
  const box = (await ownBar.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 12 + 42, box.y + box.height / 2, { steps: 12 });
  await expect(page.locator('.drag-instruction')).toContainText('휴가일에는');
  await saveDrop(page);
  await page.getByLabel('업무 그룹').selectOption('timeline');
  await drag(page, 'beom', 2);
  await expect(bar(page, 'beom')).toHaveAttribute('data-date', '2026-09-11');
  await saveDrop(page);
  expect((await state(request)).schedule.shared.personDates!.beom).toEqual(['2026-09-11']);
});

test('독립 배정 창에서 날짜·일수·인원 추가와 제거 후 저장', { tag: '@scenario-C068' }, async ({ page, request }) => {
  await write(request, independentTask(fixture(), 'shared'));
  await page.goto('/workspace/schedule-test');
  await row(page).locator('.task-assignment-button').click();
  await page.getByLabel('최지우 참여 시작').fill('2026-09-16');
  await page.getByLabel('최지우 투입 일수').fill('2');
  await page.getByRole('checkbox', { name: '다른 담당자', exact: true }).check();
  await page.getByLabel('다른 담당자 참여 시작').fill('2026-09-17');
  await page.getByRole('button', { name: '배정 변경', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const saved = await state(request);
  expect(saved.schedule.shared.personDates!.yu).toEqual(['2026-09-07', '2026-09-08', '2026-09-09']);
  expect(saved.schedule.shared.personDates!.beom).toEqual(['2026-09-16', '2026-09-17']);
  expect(saved.schedule.shared.personDates!.other).toEqual(['2026-09-17']);
  expect(saved.schedule).toEqual(calculateSchedule(saved.data));
  noOverlap(saved);
  await row(page).locator('.task-assignment-button').click();
  await page.getByRole('checkbox', { name: '최지우', exact: true }).uncheck();
  await page.getByRole('button', { name: '배정 변경', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect((await state(request)).schedule.shared.personDates!.beom).toBeUndefined();
});

test('겹침 허용·해제·되돌리기·JSON 백업이 인원별 날짜를 보존', { tag: '@scenario-C069' }, async ({ page, request }) => {
  const data = fixture();
  data.allowOverlap = true;
  const before = await write(request, data);
  await page.goto('/workspace/schedule-test');
  await drag(page, 'beom', 3);
  await saveDrop(page);
  const moved = await state(request);
  expect(moved.schedule['next-beom']).toEqual(before.schedule['next-beom']);
  await page.getByRole('button', { name: '내보내기', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /전체 데이터 백업/ }).click();
  const stream = await (await download).createReadStream();
  let json = '';
  for await (const chunk of stream!) json += chunk.toString();
  expect(JSON.parse(json).tasks[0].allocations).toHaveLength(3);
  const automatic = await write(request, setOverlapMode(moved.data, false));
  noOverlap(automatic);
  const restored = await write(request, setOverlapMode(automatic.data, true));
  expect(restored.schedule).toEqual(moved.schedule);
  await page.reload();
  await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
  await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
  page.once('dialog', d => d.accept());
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'independent.json', mimeType: 'application/json', buffer: Buffer.from(json) });
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect((await state(request)).schedule).toEqual(moved.schedule);
});

test(
  '개별 막대를 옮기는 중 다른 사람이 수정하면 변환과 이동을 저장하지 않음',
  { tag: '@scenario-C070' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await drag(page, 'beom', 3);
    const changed = await state(request);
    changed.data.tasks[3].title = '다른 사람이 바꾼 제목';
    await write(request, changed.data);
    await saveDrop(page);
    await expect(page.getByText('다른 사람이 먼저 수정해 저장되지 않았어요.', { exact: false })).toBeVisible();
    const saved = await state(request);
    expect(saved.data.tasks[0].allocations).toBeUndefined();
    expect(saved.schedule.shared.personDates!.beom).toEqual(['2026-09-09']);
    expect(saved.data.tasks[3].title).toBe('다른 사람이 바꾼 제목');
  },
);

test(
  '모바일에서도 세 막대를 각각 클릭하고 최지우 기간만 수정',
  { tag: '@scenario-C071' },
  async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/workspace/schedule-test');
    await bar(page, 'beom').scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('moa-independent-mobile.png') });
    await bar(page, 'beom').click();
    await expect(page.locator('.schedule-quick-controls strong')).toHaveText('1투입 근무일');
    await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect(page.locator('.schedule-quick-controls strong')).toHaveText('2투입 근무일');
    const saved = await state(request);
    expect(saved.schedule.shared.personDates!.yu).toHaveLength(3);
    expect(saved.schedule.shared.personDates!.beom).toHaveLength(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  },
);

test('반복 개별 이동·휴일·분할 계획의 서버 결과가 브라우저와 일치', async ({ request }) => {
  let data = fixture();
  data.tasks[0].duration = 10;
  data.holidays = [{ date: '2026-09-15', name: '휴무' }];
  data = independentTask(data, 'shared');
  const original = calculateSchedule(data).shared.personDates!;
  for (const date of ['2026-09-14', '2026-09-01', '2026-09-18', '2026-09-04']) {
    data = createMovePlan(data, 'shared', ['beom'])(date);
    const saved = await write(request, data);
    expect(saved.schedule.shared.personDates!.beom).toEqual([date]);
    expect(saved.schedule.shared.personDates!.yu).toEqual(original.yu);
    expect(saved.schedule.shared.personDates!.dong).toEqual(original.dong);
    expect(saved.schedule).toEqual(calculateSchedule(data));
    noOverlap(saved);
  }
});
