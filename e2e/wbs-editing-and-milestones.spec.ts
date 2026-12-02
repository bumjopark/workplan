import { test, expect, type Page } from '../tests/scheduleFixtures';
import { hierarchyBoard, hierarchyTask } from '../tests/hierarchyFixture';
import { row, state, write } from '../tests/rangeTestHelpers';
import { hierarchyMessages, statusColors } from '../src/taskHierarchy';
import { popoverSchedule } from '../tests/assignmentPopoverReference';
import { milestoneMessages } from '../src/milestones';
import type { Board } from '../src/types';

async function open(page: Page, tab?: 'WBS') {
  await page.clock.setFixedTime(new Date('2026-10-08T12:00:00+09:00'));
  await page.goto('/workspace/schedule-test');
  await expect(row(page, 'A')).toBeVisible();
  if (tab) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(page.locator('.wbs-table')).toBeVisible();
  }
}
const wbsRow = (page: Page, id: string) => page.locator(`.wbs-row[data-task-id="${id}"]`);
const undo = (page: Page) => page.locator('.toast').getByRole('button', { name: '되돌리기', exact: true }).click();

test(
  'WBS 표의 칸 편집은 저장 한 번·되돌리기 한 번이고 취소·잘못된 값은 데이터를 바꾸지 않는다',
  { tag: '@scenario-C365' },
  async ({ page, request }) => {
    const before = await write(request, hierarchyBoard());
    await open(page, 'WBS');
    await expect(wbsRow(page, 'A')).toHaveAttribute('data-wbs-number', '1.1');
    const cell = async (label: string, value: string, kind: 'textbox' | 'spinbutton' = 'textbox') => {
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.getByRole(kind, { name: label, exact: true }).fill(value);
      await page.getByRole(kind, { name: label, exact: true }).press('Enter');
    };
    await cell('B 산출물', '흐름도');
    await expect(page.getByRole('button', { name: 'B 산출물', exact: true })).toHaveText('흐름도');
    let saved = await state(request);
    expect(saved.revision).toBe(before.revision + 1);
    expect(saved.data.tasks.find(t => t.id === 'B')!.deliverable).toBe('흐름도');
    expect(saved.schedule).toEqual(before.schedule);
    await undo(page);
    await expect(page.getByRole('button', { name: 'B 산출물', exact: true })).toHaveText('—');
    expect((await state(request)).data).toEqual(before.data);
    // Esc and an invalid number leave the saved data as it was.
    await page.getByRole('button', { name: 'B 책임', exact: true }).click();
    await page.getByRole('textbox', { name: 'B 책임', exact: true }).fill('취소할 값');
    await page.getByRole('textbox', { name: 'B 책임', exact: true }).press('Escape');
    await cell('B 근무일', '0', 'spinbutton');
    await expect(page.getByRole('alert')).toContainText('근무일 수를 1~');
    await page.getByRole('spinbutton', { name: 'B 근무일', exact: true }).press('Escape');
    expect((await state(request)).data).toEqual(before.data);
    // Status changes nothing else and is undone in one step.
    await page.getByRole('button', { name: 'B 상태 대기', exact: true }).click();
    await page.getByRole('group', { name: 'B 상태 선택' }).getByRole('button', { name: '진행', exact: true }).click();
    await expect(page.getByRole('button', { name: 'B 상태 진행', exact: true })).toBeVisible();
    saved = await state(request);
    expect(saved.data.tasks.find(t => t.id === 'B')).toEqual({
      ...before.data.tasks.find(t => t.id === 'B'),
      status: 'doing',
    });
    expect(saved.schedule).toEqual(before.schedule);
    await undo(page);
    await expect(page.getByRole('button', { name: 'B 상태 대기', exact: true })).toBeVisible();
    expect((await state(request)).data).toEqual(before.data);
    // Duration in the table is the same transaction as the assignment popover.
    const expected = await popoverSchedule(page, request, before.data, { duration: 5 });
    await cell('B 근무일', '5', 'spinbutton');
    await expect(page.getByRole('button', { name: 'B 근무일', exact: true })).toHaveText('5');
    saved = await state(request);
    expect(saved.schedule).toEqual(expected);
    const expectedDate = await popoverSchedule(page, request, saved.data, { date: '2026-10-21' });
    await page.getByRole('button', { name: 'B 시작일', exact: true }).click();
    await page.locator('.wbs-table').getByLabel('B 시작일', { exact: true }).fill('2026-10-21');
    await page.locator('.wbs-table').getByLabel('B 시작일', { exact: true }).press('Enter');
    await expect(page.getByRole('button', { name: 'B 시작일', exact: true })).toHaveText('2026-10-21');
    expect((await state(request)).schedule).toEqual(expectedDate);
    await cell('B 업무명', 'B 설계');
    await expect(wbsRow(page, 'B').getByRole('button', { name: 'B 설계 업무명', exact: true })).toBeVisible();
    expect((await state(request)).data.tasks.find(t => t.id === 'B')!.title).toBe('B 설계');
    // The schedule shows the same tree and value.
    await page.getByRole('tab', { name: '일정', exact: true }).click();
    await expect(row(page, 'B').locator('.task-title')).toHaveText('B 설계');
  },
);

test(
  '간트 왼쪽 표의 근무일·시작일 편집은 팝오버 결과와 같고 나눈 배정·미배정은 배정 창을 연다',
  { tag: '@scenario-C366' },
  async ({ page, request }) => {
    const board = hierarchyBoard();
    board.tasks.push(
      hierarchyTask('P', {
        assigneeIds: ['p', 'q'],
        duration: 3,
        participation: [{ personId: 'q', startDay: 2, days: 2 }],
      }),
    );
    const before = await write(request, board);
    await open(page);
    const expectedDays = await popoverSchedule(page, request, before.data, { duration: 4 });
    await row(page, 'B').getByRole('button', { name: 'B 근무일', exact: true }).click();
    await page.getByRole('spinbutton', { name: 'B 근무일', exact: true }).fill('4');
    await page.keyboard.press('Enter');
    await expect(row(page, 'B').getByRole('button', { name: 'B 근무일', exact: true })).toContainText('4');
    const afterDays = await state(request);
    expect(afterDays.schedule).toEqual(expectedDays);
    const expectedDate = await popoverSchedule(page, request, afterDays.data, { date: '2026-10-21' });
    await row(page, 'B').getByRole('button', { name: 'B 시작일', exact: true }).click();
    await page.getByLabel('B 시작일', { exact: true }).fill('2026-10-21');
    await page.keyboard.press('Enter');
    await expect(row(page, 'B')).toHaveAttribute('data-start', '2026-10-21');
    const afterDate = await state(request);
    expect(afterDate.schedule).toEqual(expectedDate);
    await undo(page);
    await expect(row(page, 'B')).not.toHaveAttribute('data-start', '2026-10-21');
    expect((await state(request)).data).toEqual(afterDays.data);
    for (const [id, title] of [
      ['P', '업무 배정 변경'],
      ['T', '업무 배정'],
    ]) {
      await row(page, id)
        .getByRole('button', { name: `${id} 근무일`, exact: true })
        .click();
      await expect(page.locator('.popover, [role="dialog"]').filter({ hasText: title }).first()).toBeVisible();
      await page.keyboard.press('Escape');
    }
    expect((await state(request)).data).toEqual(afterDays.data);
  },
);

test(
  '마일스톤은 업무일에만 만들고 다이아몬드 끌기는 날짜만 바꾸며 휴무일 추가 후에는 날짜를 지키고 경고한다',
  { tag: '@scenario-C367' },
  async ({ page, request }) => {
    const board = hierarchyBoard();
    board.holidays = [{ date: '2026-10-22', name: '창립 기념일' }];
    const before = await write(request, board);
    await open(page);
    await page.getByRole('button', { name: '업무 추가', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('업무명').fill('킥오프');
    await form.getByLabel('마일스톤 (날짜 하나 · 기간 0일)').check();
    await form.getByLabel('마일스톤 날짜').fill('2026-10-22');
    await expect(form.getByRole('alert')).toHaveText(milestoneMessages.workdayOnly);
    await form.getByRole('button', { name: '업무 추가', exact: true }).click();
    await expect(form).toBeVisible();
    await form.getByLabel('마일스톤 날짜').fill('2026-10-21');
    await form.getByRole('button', { name: '업무 추가', exact: true }).click();
    await expect(form).toHaveCount(0);
    let saved = await state(request);
    const created = saved.data.tasks.find(t => t.title === '킥오프')!;
    expect(created).toMatchObject({ milestone: true, duration: 0, assigneeIds: [], earliestStart: '2026-10-21' });
    expect(saved.schedule).toEqual(before.schedule);
    const marker = row(page, created.id).locator('.milestone-marker');
    await expect(marker).toHaveAttribute('data-date', '2026-10-21');
    await expect(row(page, created.id).getByRole('button', { name: '킥오프 배정 하기' })).toBeDisabled();
    const add = row(page, created.id).getByRole('button', { name: /킥오프에 하위 업무 추가/ });
    await expect(add).toHaveAttribute('aria-disabled', 'true');
    await expect(add).toHaveAttribute('title', hierarchyMessages.milestoneParent);
    // Dragging one column onto the holiday changes nothing; two columns moves only the milestone.
    const drag = async (columns: number) => {
      await marker.scrollIntoViewIfNeeded();
      const box = (await marker.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + columns * 42, box.y + box.height / 2, { steps: 8 });
    };
    await drag(1);
    await expect(page.locator('.drag-instruction')).toContainText(milestoneMessages.workdayOnly);
    await page.mouse.up();
    expect((await state(request)).data).toEqual(saved.data);
    await drag(2);
    await page.mouse.up();
    await expect(marker).toHaveAttribute('data-date', '2026-10-23');
    saved = await state(request);
    expect(saved.data.tasks.find(t => t.id === created.id)!.earliestStart).toBe('2026-10-23');
    expect(saved.schedule).toEqual(before.schedule);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // A holiday added later on that date is accepted; the milestone keeps its date and warns.
    await write(request, {
      ...saved.data,
      holidays: [...saved.data.holidays, { date: '2026-10-23', name: '임시 휴무' }],
    });
    await page.reload();
    await expect(row(page, created.id).locator('.milestone-marker')).toHaveClass(/is-off-day/);
    await expect(row(page, created.id).getByTitle(milestoneMessages.offDay).first()).toBeVisible();
    expect((await state(request)).data.tasks.find(t => t.id === created.id)!.earliestStart).toBe('2026-10-23');
    // Dropping a task inside the milestone shows the warning bubble and keeps the data.
    const current = await state(request);
    const handle = row(page, 'B').locator('.reorder-handle');
    await handle.focus();
    await handle.press('Space');
    for (let i = 0; i < 6 && !(await row(page, created.id).getAttribute('class'))?.includes('reorder-'); i++)
      await handle.press('ArrowDown');
    await handle.press('ArrowRight');
    await expect(page.locator('.hierarchy-warning')).toHaveText(hierarchyMessages.milestoneParent);
    await expect(page.locator('.reorder-instruction')).toContainText(hierarchyMessages.milestoneParent);
    await handle.press('Enter');
    expect((await state(request)).data).toEqual(current.data);
  },
);

test(
  '막대 색을 상태 색으로 바꾸면 범례가 바뀌고 새로 고쳐도 이 브라우저에 남는다',
  { tag: '@scenario-C368' },
  async ({ page, request }) => {
    const board = hierarchyBoard();
    board.tasks = board.tasks.map(t => (t.id === 'B' ? { ...t, status: 'doing' as const } : t));
    await write(request, board);
    await open(page);
    const bar = (id: string) => row(page, id).locator('.task-bar').first();
    await expect(bar('B')).toHaveCSS('background-color', 'rgb(91, 141, 239)');
    await page.getByLabel('막대 색', { exact: true }).selectOption('status');
    const legend = page.getByLabel('막대 색 범례');
    await expect(legend).toContainText('대기');
    await expect(legend).toContainText('진행');
    await expect(legend).toContainText('완료');
    await expect(page.locator('.person-legend')).toBeHidden();
    const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
    await expect(bar('B')).toHaveCSS('background-color', rgb(statusColors.doing));
    await expect(bar('A')).toHaveCSS('background-color', rgb(statusColors.done));
    await expect(row(page, 'B')).toHaveAttribute('data-status', 'doing');
    await page.reload();
    await expect(page.getByLabel('막대 색', { exact: true })).toHaveValue('status');
    await expect(bar('B')).toHaveCSS('background-color', rgb(statusColors.doing));
  },
);

test(
  '공유 방문자는 WBS를 읽기만, 편집자는 고칠 수 있고 둘 다 문서를 요청하지 않으며 이전 문서는 소유자만 본다',
  { tag: '@scenario-C369' },
  async ({ page, request, browser, baseURL }) => {
    const board: Board = hierarchyBoard();
    await write(request, board);
    const share = await (await request.post('/api/workspaces/schedule-test/share', { data: {} })).json();
    expect(
      (await request.put('/api/workspaces/schedule-test/editor-password', { data: { password: 'Team26!!' } })).ok(),
    ).toBeTruthy();
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const guest = await context.newPage();
      const documents: string[] = [];
      guest.on('request', r => r.url().includes('/documents') && documents.push(r.url()));
      await guest.clock.setFixedTime(new Date('2026-10-08T12:00:00+09:00'));
      await guest.goto(share.url);
      await expect(guest.getByText('읽기 전용', { exact: true })).toBeVisible();
      const tabs = guest.getByRole('tablist', { name: '프로젝트 보기' }).getByRole('tab');
      await expect(tabs).toHaveText(['일정', 'WBS', '인력·공수']);
      await guest.getByRole('tab', { name: 'WBS', exact: true }).click();
      await expect(wbsRow(guest, 'A')).toContainText('산출물');
      await expect(guest.getByRole('button', { name: 'A 산출물', exact: true })).toHaveCount(0);
      await expect(guest.getByRole('button', { name: '업무 추가', exact: true })).toHaveCount(0);
      await expect(guest.locator('.legacy-documents')).toHaveCount(0);
      await guest.getByRole('button', { name: 'A 업무 상세 보기', exact: true }).click();
      await expect(guest.getByRole('dialog')).toContainText('완료 기준');
      await guest.keyboard.press('Escape');
      // An editor edits the same table with the schedule's permission.
      await guest.getByLabel('워크스페이스 편집 비밀번호', { exact: true }).fill('Team26!!');
      await guest.getByRole('button', { name: '편집 시작', exact: true }).click();
      await expect(guest.getByText('이 브라우저에서 편집 가능', { exact: true })).toBeVisible();
      await guest.getByRole('tab', { name: 'WBS', exact: true }).click();
      await guest.getByRole('button', { name: 'B 완료 기준', exact: true }).click();
      await guest.getByRole('textbox', { name: 'B 완료 기준', exact: true }).fill('검토 통과');
      await guest.getByRole('textbox', { name: 'B 완료 기준', exact: true }).press('Enter');
      await expect(guest.getByRole('button', { name: 'B 완료 기준', exact: true })).toHaveText('검토 통과');
      expect((await state(request)).data.tasks.find(t => t.id === 'B')!.acceptance).toBe('검토 통과');
      await expect(guest.locator('.legacy-documents')).toHaveCount(0);
      expect(documents).toEqual([]);
    } finally {
      await context.close();
    }
    const owned: string[] = [];
    page.on('request', r => r.url().includes('/documents') && owned.push(r.url()));
    await open(page, 'WBS');
    await expect(page.getByRole('tablist', { name: '프로젝트 보기' }).getByRole('tab')).toHaveText([
      '일정',
      'WBS',
      '인력·공수',
    ]);
    expect(owned).toEqual([]);
    await page.locator('.legacy-documents > summary').click();
    await expect(page.locator('.legacy-documents .documents-panel')).toBeVisible();
    await expect.poll(() => owned.length).toBeGreaterThan(0);
  },
);
