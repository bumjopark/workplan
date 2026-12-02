import { expect, test, type Page } from './scheduleFixtures';
import { calculateSchedule, createMovePlan, independentTask } from '../src/scheduling';
import { assignDateRange, rangeWorkDates } from '../src/rangeAssignment';
import { appendTaskLines, parseTaskLines } from '../src/bulkTasks';
import { fixture, state, write, row, selectRange, assignPeople } from './rangeTestHelpers';

async function bulk(page: Page, text: string) {
  await page.getByRole('button', { name: '업무 추가', exact: true }).first().click();
  await page.getByRole('button', { name: '여러 개 붙여넣기', exact: true }).click();
  await page.getByLabel('업무 목록 (한 줄에 하나)').fill(text);
}

test.beforeEach(async ({ page, request }) => {
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.setViewportSize({ width: 1920, height: 1000 });
  await write(request, fixture());
});

test(
  '여러 줄 붙여넣기: 순서·공백·빈 줄·중복·새 카테고리·미배정·새로고침',
  { tag: '@scenario-C009' },
  async ({ page, request }) => {
    const before = await state(request);
    await page.goto('/workspace/schedule-test');
    await bulk(page, '  API 설계  \r\n\r\n화면 개발\nAPI 설계\n');
    await expect(page.locator('.bulk-task-count')).toContainText('3개 업무');
    await page.getByRole('dialog').getByLabel('카테고리', { exact: false }).selectOption('__new');
    await page.getByLabel('새 카테고리 이름').fill('신규');
    await page.getByLabel('업무 유형').selectOption('FE');
    await page.getByLabel('공통 메모').fill('공통 내용');
    await page.getByRole('button', { name: '3개 업무 추가', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request),
      added = saved.data.tasks.slice(4);
    expect(added.map((t: any) => t.title)).toEqual(['API 설계', '화면 개발', 'API 설계']);
    expect(new Set(added.map((t: any) => t.id)).size).toBe(3);
    for (const t of added) {
      expect(t.assigneeIds).toEqual([]);
      expect(t.duration).toBeNull();
      expect(t.notes).toBe('공통 내용');
      expect(t.type).toBe('FE');
      expect(saved.schedule[t.id]).toBeUndefined();
    }
    expect(saved.schedule).toEqual(before.schedule);
    await page.reload();
    await expect(page.locator('.task-unassigned')).toHaveCount(4);
  },
);

test(
  '일괄 입력의 긴 줄·여러 열·최대 개수를 거부하며 어떤 업무도 일부 저장하지 않음',
  { tag: '@scenario-C010' },
  async ({ page, request }) => {
    const before = await state(request);
    await page.goto('/workspace/schedule-test');
    await bulk(page, '정상 업무\n' + '가'.repeat(161));
    await expect(page.getByRole('alert')).toContainText('2번째 줄');
    await page.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
    expect((await state(request)).revision).toBe(before.revision);
    await page.getByLabel('업무 목록 (한 줄에 하나)').fill('업무\t메모');
    await expect(page.getByRole('alert').first()).toContainText('한 열');
    await page
      .getByLabel('업무 목록 (한 줄에 하나)')
      .fill(Array.from({ length: 997 }, (_, i) => `업무 ${i}`).join('\n'));
    await expect(page.getByRole('alert').first()).toContainText('996개');
    await page.keyboard.press('Escape');
    expect((await state(request)).data.tasks).toHaveLength(4);
    expect(parseTaskLines('\r\n A \rB\n\n', 100).titles).toEqual(['A', 'B']);
    expect(() => appendTaskLines(fixture(), ' \n ', { categoryId: 'cat', type: 'BE', notes: '' })).toThrow();
  },
);

test(
  '일괄 추가 네트워크 실패 후 입력을 유지하고 재시도와 한 번 되돌리기로 전체 묶음 처리',
  { tag: '@scenario-C011' },
  async ({ page, request }) => {
    const before = await state(request);
    await page.goto('/workspace/schedule-test');
    await bulk(page, '하나\n둘');
    await page.getByRole('dialog').getByLabel('카테고리', { exact: false }).selectOption('__new');
    await page.getByLabel('새 카테고리 이름').fill('함께 되돌릴 새 분류');
    await page.route('**/api/state?workspace=schedule-test', route =>
      route.request().method() === 'PUT' ? route.abort() : route.continue(),
    );
    await page.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('저장 결과');
    await expect(page.getByLabel('업무 목록 (한 줄에 하나)')).toHaveValue('하나\n둘');
    await expect(page.getByLabel('새 카테고리 이름')).toHaveValue('함께 되돌릴 새 분류');
    expect((await state(request)).data).toEqual(before.data);
    await page.unroute('**/api/state?workspace=schedule-test');
    await page.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const saved = await state(request);
    expect(saved.data.tasks).toHaveLength(6);
    expect(saved.data.categories).toHaveLength(before.data.categories.length + 1);
    await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
    await expect(page.locator('.task-row')).toHaveCount(before.data.tasks.length);
    const undone = await state(request);
    expect(undone.data).toEqual(before.data);
    expect(undone.schedule).toEqual(before.schedule);
    await page.reload();
    expect((await state(request)).data).toEqual(before.data);
  },
);

for (const zoom of [26, 42, 60])
  for (const reverse of [false, true])
    test(
      `빈 칸 ${reverse ? '왼쪽' : '오른쪽'} 드래그 · 눈금 ${zoom} · 선택 후 배정`,
      { tag: '@scenario-C012' },
      async ({ page, request }) => {
        await page.goto('/workspace/schedule-test');
        await page.getByLabel('시간 눈금').selectOption(String(zoom));
        const before = await state(request);
        await selectRange(
          page,
          'pending',
          reverse ? '2026-09-11' : '2026-09-07',
          reverse ? '2026-09-07' : '2026-09-11',
          zoom,
          false,
        );
        await expect(page.locator('.range-selection-cell')).toHaveCount(5);
        expect((await state(request)).revision).toBe(before.revision);
        await page.mouse.up();
        await expect(page.getByRole('dialog', { name: '선택한 날짜에 배정' })).toBeVisible();
        await assignPeople(page, ['김하늘']);
        const saved = await state(request);
        expect(saved.schedule.pending.personDates!.a).toEqual([
          '2026-09-07',
          '2026-09-08',
          '2026-09-09',
          '2026-09-10',
          '2026-09-11',
        ]);
        expect(saved.schedule['a-work'].start).toBe('2026-09-14');
        expect(saved.schedule['b-work']).toEqual(before.schedule['b-work']);
        expect(saved.schedule).toEqual(calculateSchedule(saved.data));
        await page.reload();
        await expect(row(page).locator('.task-bar')).toHaveCount(1);
      },
    );

test(
  '휴무일·서로 다른 휴가를 제외하여 같은 구간에서 각자 다른 투입일 배정',
  { tag: '@scenario-C013' },
  async ({ page, request }) => {
    const data = fixture();
    data.holidays = [{ date: '2026-09-08', name: '회사 휴무' }];
    data.leaves = [
      { id: 'l', personId: 'a', start: '2026-09-09', end: '2026-09-09', label: '휴가' },
      { id: 'l2', personId: 'c', start: '2026-09-07', end: '2026-09-11', label: '휴가' },
    ];
    await write(request, data);
    await page.goto('/workspace/schedule-test');
    await selectRange(page, 'pending', '2026-09-07', '2026-09-11');
    await expect(page.getByRole('checkbox', { name: '최지우', exact: true })).toBeDisabled();
    await expect(page.locator('.range-selection-cell')).toHaveCount(4);
    await assignPeople(page, ['김하늘', '이도윤']);
    const saved = await state(request);
    expect(saved.schedule.pending.personDates).toEqual({
      a: ['2026-09-07', '2026-09-10', '2026-09-11'],
      b: ['2026-09-07', '2026-09-09', '2026-09-10', '2026-09-11'],
    });
    expect(saved.data.tasks[0].duration).toBe(4);
    await page.screenshot({
      path: test.info().outputPath('moa-range-holidays.png'),
      clip: { x: 0, y: 0, width: 1400, height: 600 },
    });
  },
);

test(
  '클릭 한 칸 배정과 휴일 시작 차단, Esc·다른 행 드롭·팝업 취소는 저장 없음',
  { tag: '@scenario-C014' },
  async ({ page, request }) => {
    const data = fixture();
    data.holidays = [{ date: '2026-09-08', name: '휴일' }];
    const before = await write(request, data);
    await page.goto('/workspace/schedule-test');
    await selectRange(page, 'pending', '2026-09-08', '2026-09-08');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await selectRange(page, 'pending', '2026-09-09', '2026-09-11', 42, false);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await selectRange(page, 'pending', '2026-09-09', '2026-09-11', 42, false);
    const other = (await row(page, 'a-work').boundingBox())!;
    await page.mouse.move(900, other.y + 20);
    await page.mouse.up();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await selectRange(page, 'pending', '2026-09-09', '2026-09-09');
    await page.getByRole('button', { name: '취소', exact: true }).click();
    expect((await state(request)).revision).toBe(before.revision);
    await selectRange(page, 'pending', '2026-09-09', '2026-09-09');
    await assignPeople(page, ['최지우']);
    expect((await state(request)).schedule.pending.personDates!.c).toEqual(['2026-09-09']);
  },
);

for (const overlap of [false, true])
  test(
    `기존 공동 업무에 담당자 추가·한 사람만 구간 교체 (${overlap ? '겹침' : '자동'})`,
    { tag: '@scenario-C015' },
    async ({ page, request }) => {
      let data = fixture();
      data.allowOverlap = overlap;
      data.tasks[0] = { ...data.tasks[0], assigneeIds: ['a', 'b'], duration: 3 };
      data = independentTask(data, 'pending');
      const before = await write(request, data);
      await page.goto('/workspace/schedule-test');
      await selectRange(page, 'pending', '2026-09-14', '2026-09-15');
      await assignPeople(page, ['최지우']);
      let saved = await state(request);
      expect(saved.schedule.pending.personDates!.a).toEqual(before.schedule.pending.personDates!.a);
      expect(saved.schedule.pending.personDates!.b).toEqual(before.schedule.pending.personDates!.b);
      expect(saved.schedule.pending.personDates!.c).toEqual(['2026-09-14', '2026-09-15']);
      await selectRange(page, 'pending', '2026-09-01', '2026-09-02');
      await page.getByRole('checkbox', { name: '최지우', exact: true }).check();
      await expect(page.locator('.range-replacement-note')).toContainText('기존 배정');
      await page.getByRole('button', { name: '이 구간에 배정' }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      saved = await state(request);
      expect(saved.schedule.pending.personDates!.c).toEqual(['2026-09-01', '2026-09-02']);
      expect(saved.schedule.pending.personDates!.a).toEqual(before.schedule.pending.personDates!.a);
      expect(saved.data.tasks[0].assigneeIds).toEqual(['a', 'b', 'c']);
    },
  );

test('분할 일정과 같은 시작일을 선택해도 선택 범위로 정확히 교체', async ({ request }) => {
  let data = fixture();
  data = assignDateRange(data, 'pending', ['a'], '2026-09-07', '2026-09-18');
  data = createMovePlan(data, 'a-work', ['a'])('2026-09-09');
  const split = calculateSchedule(data).pending.personDates!.a;
  expect(split.at(-1)).not.toBe('2026-09-18');
  data = assignDateRange(data, 'pending', ['a'], '2026-09-07', '2026-09-11');
  const saved = await write(request, data);
  expect(saved.schedule.pending.personDates!.a).toEqual(rangeWorkDates(data, '2026-09-07', '2026-09-11', 'a'));
});

for (const kind of ['bulk', 'range'])
  test(`${kind} 입력 중 동시 수정은 상대방 변경 보존`, { tag: '@scenario-C016' }, async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    if (kind === 'bulk') await bulk(page, '일괄 A\n일괄 B');
    else {
      await selectRange(page, 'pending', '2026-09-07', '2026-09-11');
      await page.getByRole('checkbox', { name: '김하늘', exact: true }).check();
    }
    const changed = await state(request);
    changed.data.tasks[1].title = '동료의 수정';
    await write(request, changed.data);
    await page.getByRole('button', { name: kind === 'bulk' ? '2개 업무 추가' : '이 구간에 배정', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('다른 사람이 먼저');
    const saved = await state(request);
    expect(saved.data.tasks[1].title).toBe('동료의 수정');
    expect(saved.data.tasks).toHaveLength(4);
    expect(saved.schedule.pending).toBeUndefined();
  });

test('모바일 범위 배정·일괄 입력과 화면 경계 유지', { tag: '@scenario-C017' }, async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/workspace/schedule-test');
  await selectRange(page, 'pending', '2026-09-07', '2026-09-08');
  await expect(page.getByRole('dialog')).toBeVisible();
  const box = (await page.getByRole('dialog').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  await page.screenshot({ path: test.info().outputPath('moa-range-mobile.png') });
  await assignPeople(page, ['이도윤']);
  expect((await state(request)).schedule.pending.personDates!.b).toHaveLength(2);
  await bulk(page, '모바일 A\n모바일 B');
  await page.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect((await state(request)).data.tasks).toHaveLength(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test(
  '담당자가 없어도 업무 일괄 생성 가능하고 범위 배정은 담당자 추가 안내',
  { tag: '@scenario-C018' },
  async ({ page, request }) => {
    const data = fixture();
    data.people = [];
    data.tasks = data.tasks.slice(0, 1);
    await write(request, data);
    await page.goto('/workspace/schedule-test');
    await selectRange(page, 'pending', '2026-09-07', '2026-09-11');
    await expect(page.getByText('상단 ‘담당자 관리’에서 담당자를 먼저 추가해 주세요.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '이 구간에 배정' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await bulk(page, '나중에 배정 A\n나중에 배정 B');
    await page.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).data.tasks).toHaveLength(3);
  },
);

test(
  '휴무일 추가 중 다른 업무를 편집해도 취소 후 원래 지정한 시작일 복구',
  { tag: '@scenario-C019' },
  async ({ page, request }) => {
    const data = fixture();
    data.tasks[1].duration = 2;
    data.tasks[0] = { ...data.tasks[0], assigneeIds: ['a'], duration: 1, earliestStart: '2026-09-10' };
    data.tasks = [data.tasks[1], data.tasks[0], data.tasks[2], data.tasks[3]];
    const before = await write(request, data);
    await page.goto('/workspace/schedule-test');
    await page.getByRole('button', { name: '2026-09-08 업무일 설정', exact: true }).click();
    await page.getByRole('button', { name: /^휴일/ }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await row(page, 'b-work').locator('.task-bar').first().click();
    await page.getByRole('button', { name: '기간 하루 늘리기' }).click();
    await expect(row(page, 'b-work').locator('.task-duration')).toHaveText('6일');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '2026-09-08 휴일 설정', exact: true }).click();
    await page.getByRole('button', { name: /^업무일/ }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).schedule.pending).toEqual(before.schedule.pending);
    await expect(row(page)).toHaveAttribute('data-start', '2026-09-10');
  },
);

test(
  '연말·연초 범위와 윤년 휴무일·휴가가 날짜와 일수에 정확히 반영',
  { tag: '@scenario-C020' },
  async ({ page, request }) => {
    await page.goto('/workspace/schedule-test');
    await selectRange(page, 'pending', '2026-12-30', '2027-01-05');
    await assignPeople(page, ['이도윤']);
    expect((await state(request)).schedule.pending.personDates!.b).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-04',
      '2027-01-05',
    ]);
    const data = fixture();
    data.startDate = '2028-02-25';
    data.holidays = [{ date: '2028-02-29', name: '윤일 휴무' }];
    data.leaves = [{ id: 'l', personId: 'a', start: '2028-03-01', end: '2028-03-01', label: '휴가' }];
    const saved = await write(request, assignDateRange(data, 'pending', ['a', 'b'], '2028-02-25', '2028-03-03'));
    expect(saved.schedule.pending.personDates!.a).toEqual(['2028-02-25', '2028-02-28', '2028-03-02', '2028-03-03']);
    expect(saved.schedule.pending.personDates!.b).toHaveLength(5);
    expect(() => rangeWorkDates(data, '2026-02-30', '2026-03-02')).toThrow();
  },
);

test(
  '선택 중 오른쪽 자동 스크롤과 취소, 같은 날짜 전부 휴가이면 배정 불가',
  { tag: '@scenario-C021' },
  async ({ page, request }) => {
    const data = fixture();
    data.leaves = data.people.map(p => ({
      id: 'leave-' + p.id,
      personId: p.id,
      start: '2026-09-07',
      end: '2026-09-07',
      label: '휴가',
    }));
    const before = await write(request, data);
    await page.goto('/workspace/schedule-test');
    await selectRange(page, 'pending', '2026-09-07', '2026-09-07');
    await expect(page.getByRole('checkbox', { name: '김하늘', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '이 구간에 배정' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await selectRange(page, 'pending', '2026-09-09', '2026-09-11', 42, false);
    const track = (await row(page).locator('.task-track').boundingBox())!;
    const scrollBefore = await page.locator('.timeline').evaluate(e => e.scrollLeft);
    await page.mouse.move(1910, track.y + 2, { steps: 12 });
    await expect.poll(() => page.locator('.timeline').evaluate(e => e.scrollLeft)).toBeGreaterThan(scrollBefore + 50);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect((await state(request)).revision).toBe(before.revision);
  },
);
