import { test, expect, type Page, type Locator } from '../tests/scheduleFixtures';
import { hierarchyBoard } from '../tests/hierarchyFixture';
import { row, state, write } from '../tests/rangeTestHelpers';

const search = (page: Page) => page.getByLabel('업무 검색', { exact: true });
const duration = (page: Page) => page.getByRole('spinbutton', { name: 'B 근무일', exact: true });
const deferred = (page: Page) => page.getByRole('status').filter({ hasText: '검색 결과 적용을 기다리고 있어요' });
async function openDuration(page: Page, value: string) {
  await page.getByRole('button', { name: 'B 근무일', exact: true }).click();
  await duration(page).fill(value);
}

test.beforeEach(async ({ page, request }) => {
  await page.clock.setFixedTime(new Date('2026-10-08T12:00:00+09:00'));
  await write(request, hierarchyBoard());
  await page.goto('/workspace/schedule-test');
  await expect(row(page, 'A')).toBeVisible();
});

for (const openCell of [false, true]) {
  test(
    `검색 실제 키 입력과 중간 커서를 유지한다 · 열린 칸 ${openCell}`,
    { tag: '@scenario-C387' },
    async ({ page, request }) => {
      const before = await state(request);
      if (openCell) await openDuration(page, '0');
      await search(page).click();
      await page.keyboard.type('abc');
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.type('xy');
      await expect(search(page)).toHaveValue('axybc');
      expect(await search(page).evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(3);
      await page.keyboard.press('Backspace');
      await expect(search(page)).toHaveValue('axbc');
      expect(await search(page).evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(2);
      if (openCell) {
        await expect(duration(page)).toHaveValue('0');
        await expect(row(page, 'B')).toBeVisible();
        await expect(deferred(page)).toBeVisible();
        await duration(page).press('Escape');
      }
      await expect(row(page, 'B')).toHaveCount(0);
      await expect(deferred(page)).toHaveCount(0);
      expect((await state(request)).data).toEqual(before.data);
    },
  );

  test(
    `검색 한글 IME 조합을 유지한다 · 열린 칸 ${openCell}`,
    { tag: '@scenario-C388' },
    async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'Input.imeSetComposition requires Chromium CDP');
      if (openCell) await openDuration(page, '0');
      await search(page).click();
      const cdp = await page.context().newCDPSession(page);
      try {
        for (const word of [
          ['ㅅ', '서', '설'],
          ['ㄱ', '계'],
        ]) {
          for (const text of word)
            await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
          await cdp.send('Input.insertText', { text: word.at(-1)! });
        }
        await expect(search(page)).toHaveValue('설계');
        if (openCell) {
          await expect(duration(page)).toHaveValue('0');
          await expect(deferred(page)).toBeVisible();
        }
      } finally {
        await cdp.detach();
      }
    },
  );
}

test('검색 필터는 진행 중인 저장 뒤에 최신 검색어를 적용한다', { tag: '@scenario-C389' }, async ({ page, request }) => {
  const before = await state(request);
  let release!: () => void, sent!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const sending = new Promise<void>(resolve => {
    sent = resolve;
  });
  await page.route('**/api/state?*', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    sent();
    await gate;
    await route.continue();
  });
  try {
    await openDuration(page, '4');
    await search(page).click();
    await sending;
    await page.keyboard.type('A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('C');
    await expect(search(page)).toHaveValue('C');
    await expect(duration(page)).toHaveValue('4');
    await expect(deferred(page)).toBeVisible();
    expect((await state(request)).data).toEqual(before.data);
    release();
    await expect(duration(page)).toHaveCount(0);
    await expect(row(page, 'B')).toHaveCount(0);
    await expect(row(page, 'C')).toBeVisible();
    await expect(deferred(page)).toHaveCount(0);
    expect((await state(request)).data.tasks.find(task => task.id === 'B')!.duration).toBe(4);
  } finally {
    release();
  }
});

test(
  '검색 필터는 저장 실패에 입력을 지키고 재시도 성공 후 적용한다',
  { tag: '@scenario-C389' },
  async ({ page, request }) => {
    await page.route('**/api/state?*', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      await route.fulfill({ status: 503, json: { error: '잠시 후 다시 저장해 주세요.' } });
    });
    await openDuration(page, '4');
    await search(page).click();
    await page.keyboard.type('C');
    await expect(search(page)).toHaveValue('C');
    await expect(duration(page)).toHaveValue('4');
    await expect(deferred(page)).toBeVisible();
    await expect(page.locator('.inline-cell-error')).toContainText('잠시 후 다시 저장');
    expect((await state(request)).data.tasks.find(task => task.id === 'B')!.duration).toBe(3);
    await page.unroute('**/api/state?*');
    await duration(page).press('Enter');
    await expect(row(page, 'B')).toHaveCount(0);
    await expect(row(page, 'C')).toBeVisible();
    await expect(deferred(page)).toHaveCount(0);
    expect((await state(request)).data.tasks.find(task => task.id === 'B')!.duration).toBe(4);
  },
);

for (const wbs of [false, true])
  test(
    `수정하지 않은 열린 칸의 원격 삭제는 복구 없이 닫는다 · WBS ${wbs}`,
    { tag: '@scenario-C390' },
    async ({ page, request }) => {
      if (wbs) await page.getByRole('tab', { name: 'WBS', exact: true }).click();
      await page.getByRole('button', { name: wbs ? 'B 산출물' : 'B 근무일', exact: true }).click();
      await expect(
        page.getByRole(wbs ? 'textbox' : 'spinbutton', { name: wbs ? 'B 산출물' : 'B 근무일', exact: true }),
      ).toBeVisible();
      const remote = (await state(request)).data;
      remote.tasks = remote.tasks.filter(task => task.id !== 'B');
      const deleted = await write(request, remote);
      await expect(page.locator(`${wbs ? '.wbs-row' : '.task-row'}[data-task-id="B"]`)).toHaveCount(0, {
        timeout: 10000,
      });
      await expect(page.getByRole('dialog', { name: '보관된 초안' })).toHaveCount(0);
      await page.getByRole('tab', { name: wbs ? '일정' : 'WBS', exact: true }).click();
      await expect(page.getByRole('tab', { name: wbs ? '일정' : 'WBS', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect((await state(request)).data).toEqual(deleted.data);
      expect((await state(request)).revision).toBe(deleted.revision);
    },
  );

// Inspect the value in the same event, before promises can hide React's controlled-input rollback.
async function immediateSelection(select: Locator, value: string) {
  return select.evaluate((element: HTMLSelectElement, next) => {
    element.value = next;
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return element.value;
  }, value);
}

test('열린 칸이 없는 그룹·담당자·체험 코스 선택은 즉시 반영된다', { tag: '@scenario-C391' }, async ({ page }) => {
  const people = page.getByLabel('담당자 필터', { exact: true });
  expect(await immediateSelection(people, '__unassigned')).toBe('__unassigned');
  await expect(row(page, 'B')).toHaveCount(0);
  await people.selectOption('all');
  expect(await immediateSelection(page.getByLabel('업무 그룹', { exact: true }), 'people')).toBe('people');
  await page.goto('/demo');
  const course = page.getByLabel('체험 코스', { exact: true });
  await expect(course).toBeVisible();
  expect(await immediateSelection(course, 'wbs')).toBe('wbs');
  await expect(page.getByRole('tab', { name: 'WBS', exact: true })).toHaveAttribute('aria-selected', 'true');
});
