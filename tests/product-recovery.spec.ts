import { test, expect } from './scheduleFixtures';
import { fixture, state, write, selectRange } from './rangeTestHelpers';
import { bulkInput, editTitle, dragHeader } from './productHelpers';
import { calculateSchedule, prepareEdit } from '../src/scheduling';
import { shiftPeopleSchedule } from '../src/personSchedule';

test.beforeEach(async ({ page, request }) => {
  await write(request, fixture());
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00'));
  await page.goto('/workspace/schedule-test');
  await page.locator('.timeline').waitFor();
});

test(
  '내 변경을 토스트·키보드로 연속 되돌리고 다른 사람의 변경은 되돌리지 않음',
  { tag: '@scenario-C146' },
  async ({ page, request }) => {
    const before = await state(request);
    await editTitle(page, '첫 수정');
    await expect(page.locator('.toast-undo')).toBeVisible();
    await editTitle(page, '두 번째 수정');
    await page.locator('.toast-undo').click();
    await expect.poll(async () => (await state(request)).data.tasks[0].title).toBe('첫 수정');
    await expect(page.getByLabel('내 변경 되돌리기')).toBeEnabled();
    await page.locator('.planner-statusbar').click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await state(request)).data.tasks[0].title).toBe(before.data.tasks[0].title);
    await expect(page.getByLabel('내 변경 되돌리기')).toBeDisabled();
    const other = (await state(request)).data;
    other.tasks[1].title = '동료의 업무';
    await write(request, other);
    await page.reload();
    await expect(page.getByLabel('내 변경 되돌리기')).toBeDisabled();
  },
);

test('검색 입력 중 Ctrl+Z는 일정 되돌리기를 실행하지 않음', { tag: '@scenario-C147' }, async ({ page, request }) => {
  await editTitle(page, '내 수정');
  const before = await state(request);
  await page.getByLabel('업무 검색').fill('입력');
  await page.keyboard.press('ControlOrMeta+z');
  expect((await state(request)).revision).toBe(before.revision);
});

test(
  '내 되돌리기 직전 동료가 저장하면 409로 차단하고 동료 변경 유지',
  { tag: '@scenario-C148' },
  async ({ page, request }) => {
    await editTitle(page, '내 수정');
    let intercepted = false;
    await page.route('**/api/undo?workspace=schedule-test', async route => {
      if (!intercepted) {
        intercepted = true;
        const other = (await state(request)).data;
        other.tasks[1].notes = '마지막 동료 수정';
        await write(request, other);
      }
      await route.continue();
    });
    await page.getByLabel('내 변경 되돌리기').click();
    await expect(page.getByRole('alert')).toContainText('되돌리지 않았어요');
    expect((await state(request)).data.tasks[1].notes).toBe('마지막 동료 수정');
    expect((await state(request)).data.tasks[0].title).toBe('내 수정');
    await expect(page.getByLabel('내 변경 되돌리기')).toBeDisabled();
  },
);

test(
  '여러 업무 초안을 충돌 후 복사·보관·새로고침·최신 상태에 재적용',
  { tag: '@scenario-C149' },
  async ({ page, request }, info) => {
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (value: string) => {
            (window as any).copiedDraft = value;
          },
        },
      });
    });
    await bulkInput(page);
    await page.getByLabel('공통 메모').fill('긴 입력 내용을 보존 🧩');
    const other = (await state(request)).data;
    other.tasks[1].notes = '동료가 남긴 메모';
    await write(request, other);
    await page.getByRole('button', { name: '3개 업무 추가', exact: true }).click();
    const recovery = page.getByRole('dialog', { name: '보관된 초안' });
    await expect(recovery).toBeVisible();
    await expect(page.getByLabel('보관된 초안 내용')).toContainText('입력한 업무 C');
    await page.getByRole('button', { name: '초안 복사' }).click();
    expect(await page.evaluate(() => (window as any).copiedDraft)).toContain('긴 입력 내용을 보존 🧩');
    await page.screenshot({ path: info.outputPath('conflict-draft.png') });
    await page.getByRole('button', { name: '최신 일정 보기' }).click();
    await page.reload();
    await page.getByRole('button', { name: '초안 다시 열기' }).click();
    await expect(page.getByLabel('보관된 초안 내용')).toContainText('입력한 업무 C');
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await page.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(recovery).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.tasks).toHaveLength(7);
    expect(saved.data.tasks[1].notes).toBe('동료가 남긴 메모');
    expect(saved.data.tasks.at(-1)!.notes).toBe('긴 입력 내용을 보존 🧩');
    await expect(page.locator('.recovery-banner')).toHaveCount(0);
    await page.getByLabel('내 변경 되돌리기').click();
    await expect.poll(async () => (await state(request)).data.tasks.length).toBe(4);
    expect((await state(request)).data.tasks[1].notes).toBe('동료가 남긴 메모');
  },
);

test('같은 업무명 충돌은 초안을 보관하고 덮어쓰기를 거절', { tag: '@scenario-C150' }, async ({ page, request }) => {
  await page.locator('.task-details-button').first().click();
  await page.getByLabel('업무명').fill('내가 입력한 업무명');
  const other = (await state(request)).data;
  other.tasks[0].title = '동료가 확정한 업무명';
  await write(request, other);
  await page.getByRole('button', { name: '변경 사항 저장' }).click();
  await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
  await expect(page.getByRole('dialog')).toContainText('업무명 항목에 다른 사람의 변경');
  await expect(page.getByRole('button', { name: '초안 적용', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('보관된 초안 내용')).toContainText('내가 입력한 업무명');
  expect((await state(request)).data.tasks[0].title).toBe('동료가 확정한 업무명');
});

test(
  '다시 검토한 뒤 또 충돌해도 원래 초안 유지, 새 변경을 포함해서 재적용',
  { tag: '@scenario-C151' },
  async ({ page, request }) => {
    await bulkInput(page, '다시 충돌 A\n다시 충돌 B');
    let other = (await state(request)).data;
    other.tasks[1].notes = '1차';
    await write(request, other);
    await page.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    other = (await state(request)).data;
    other.tasks[2].notes = '2차';
    await write(request, other);
    await page.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(page.getByRole('button', { name: '최신 일정에서 다시 검토' })).toBeVisible();
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await page.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const saved = await state(request);
    expect(saved.data.tasks).toHaveLength(6);
    expect(saved.data.tasks[1].notes).toBe('1차');
    expect(saved.data.tasks[2].notes).toBe('2차');
  },
);

test(
  '전체 미루기 초안은 동료가 추가한 휴무일을 건너뛰어 재계산',
  { tag: '@scenario-C152' },
  async ({ page, request }) => {
    const before = await state(request);
    await page.getByRole('button', { name: '담당자 일정 조정' }).click();
    await page.getByRole('button', { name: '전체 미루기', exact: true }).click();
    await dragHeader(page, '2026-09-07', '2026-09-10');
    const latest = prepareEdit(before.data, { ...before.data, holidays: [{ date: '2026-09-08', name: '동료 휴무' }] });
    await write(request, latest);
    await page.getByRole('button', { name: '전체 미루기 확정' }).click();
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await expect(page.getByRole('region', { name: '초안 재적용 미리보기' })).toBeVisible();
    const expected = calculateSchedule(shiftPeopleSchedule(latest, [{ personId: 'a', days: 2 }], '2026-09-07'));
    await page.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await state(request)).schedule).toEqual(expected);
  },
);

test(
  '선택한 업무가 삭제되면 범위 배정 초안을 재적용하지 않음',
  { tag: '@scenario-C153' },
  async ({ page, request }) => {
    await selectRange(page, 'pending', '2026-09-09', '2026-09-10');
    await page.getByRole('checkbox', { name: '김하늘', exact: true }).check();
    const latest = (await state(request)).data;
    latest.tasks = latest.tasks.filter((t: any) => t.id !== 'pending');
    await write(request, latest);
    await page.getByRole('button', { name: '이 구간에 배정' }).click();
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await expect(page.getByRole('dialog')).toContainText('업무가 삭제');
    await expect(page.getByRole('button', { name: '초안 적용', exact: true })).toHaveCount(0);
  },
);

test(
  '저장은 완료됐지만 응답이 유실된 일괄 추가 재시도에서 중복 없음',
  { tag: '@scenario-C154' },
  async ({ page, request }) => {
    await bulkInput(page, '응답 유실 A\n응답 유실 B');
    let intercepted = false;
    await page.route('**/api/state?workspace=schedule-test', async route => {
      if (route.request().method() === 'PUT' && !intercepted) {
        intercepted = true;
        await route.fetch();
        await route.abort();
      } else await route.continue();
    });
    await page.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('저장 결과');
    expect(intercepted).toBe(true);
    expect((await state(request)).data.tasks).toHaveLength(6);
    await page.getByRole('button', { name: '2개 업무 추가', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await expect(page.getByRole('dialog')).toContainText('이미 반영');
    await page.getByRole('button', { name: '확인 완료', exact: true }).click();
    expect((await state(request)).data.tasks).toHaveLength(6);
  },
);

test(
  '저장소가 막혀도 복구 초안은 현재 일정 화면의 메모리에 남음',
  { tag: '@scenario-C155' },
  async ({ page, request }) => {
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new Error('blocked');
      };
    });
    await bulkInput(page, '보관할 초안');
    const latest = (await state(request)).data;
    latest.tasks[1].notes = '동료';
    await write(request, latest);
    await page.getByRole('button', { name: '1개 업무 추가', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('현재 화면에만');
    await page.getByRole('button', { name: '최신 일정 보기' }).click();
    await expect(page.locator('.recovery-banner')).toBeVisible();
    await page.getByRole('button', { name: '초안 다시 열기' }).click();
    await expect(page.getByLabel('보관된 초안 내용')).toContainText('보관할 초안');
  },
);

for (const shared of [false, true])
  test(
    `일정이 배정된 업무 삭제 충돌의 초안도 새로고침 후 복구: ${shared ? '비회원' : '소유자'}`,
    { tag: '@scenario-C156' },
    async ({ page: owner, request, browser, baseURL }) => {
      const { ensurePlan } = await import('../src/scheduling');
      await write(request, ensurePlan(fixture()));
      const context = shared
        ? await browser.newContext({
            baseURL,
            storageState: { cookies: [], origins: [] },
            extraHTTPHeaders: { Origin: baseURL! },
          })
        : null;
      const page = context ? await context.newPage() : owner;
      try {
        if (shared) {
          const path = '/api/workspaces/schedule-test';
          const { url } = await (await request.post(path + '/share', { data: {} })).json();
          expect((await request.put(path + '/editor-password', { data: { password: 'Recovery26!' } })).ok()).toBe(true);
          expect(
            (
              await page.request.post(path + '/editor-session?share=' + url.split('/').at(-1), {
                data: { password: 'Recovery26!' },
              })
            ).ok(),
          ).toBe(true);
          await page.goto(url);
        } else await page.reload();
        await page.locator('.task-row[data-task-id="a-work"] .task-details-button').click();
        const latest = (await state(request)).data;
        latest.tasks.find(t => t.id === 'b-work')!.notes = '동료 메모 유지';
        await write(request, latest);
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('button', { name: '삭제', exact: true }).click();
        await expect(page.getByRole('dialog', { name: '보관된 초안' })).toBeVisible();
        await page.reload();
        await page.getByRole('button', { name: '초안 다시 열기' }).click();
        await expect(page.getByLabel('보관된 초안 내용')).toContainText('업무 삭제: 김하늘 기존 업무');
        await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
        await page.getByRole('button', { name: '초안 적용', exact: true }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        const saved = await state(request);
        expect(saved.data.tasks.some(t => t.id === 'a-work')).toBe(false);
        expect(saved.data.tasks.find(t => t.id === 'b-work')!.notes).toBe('동료 메모 유지');
      } finally {
        await context?.close();
      }
    },
  );
