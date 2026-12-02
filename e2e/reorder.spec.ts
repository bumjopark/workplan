import { test, expect } from '../tests/scheduleFixtures';
import { demoState } from '../src/demo';
import { calculateSchedule, createMovePlan, independentTasks } from '../src/scheduling';

const path = '/api/state?workspace=schedule-test';

test(
  '드래그로 표시 순서 저장: 분할·개별 배정 날짜 보존, 공유 조회·새로고침·되돌리기',
  { tag: '@scenario-C285' },
  async ({ page, request, browser }) => {
    const previous = await (await request.get(path)).json();
    let data = demoState().data;
    data = independentTasks(data, new Set(data.tasks.map(t => t.id)));
    // The week's Monday may itself be a substitute holiday.
    data = createMovePlan(data, 'demo-3', ['frontend'])(calculateSchedule(data)['demo-0'].start);
    const beforeSchedule = calculateSchedule(data);
    expect((await request.put(path, { data: { revision: previous.revision, data } })).ok()).toBeTruthy();
    await page.goto('/workspace/schedule-test');
    const handle = page.getByRole('button', { name: '방향 정리 업무 순서 이동', exact: true });
    const target = page.locator('.task-row[data-task-id="demo-1"]');
    const a = (await handle.boundingBox())!,
      b = (await target.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, b.y + b.height - 4, { steps: 10 });
    await expect(target).toHaveClass(/reorder-after/);
    await page.mouse.up();
    await expect(page.locator('.task-row').first()).toHaveAttribute('data-task-id', 'demo-1');
    let saved = await (await request.get(path)).json();
    expect(saved.schedule).toEqual(beforeSchedule);
    // A collapsed category moves with all its hidden tasks.
    await page.locator('.task-group[data-category-id="plan"] .group-toggle').click();
    const category = page.getByRole('button', { name: '기획 카테고리 순서 이동', exact: true });
    const group = page.locator('.task-group[data-category-id="build"]');
    const c = (await category.boundingBox())!,
      d = (await group.boundingBox())!;
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width / 2, d.y + d.height - 4, { steps: 10 });
    await page.mouse.up();
    await expect(page.locator('.task-group').nth(1)).toHaveAttribute('data-category-id', 'plan');
    saved = await (await request.get(path)).json();
    expect(saved.schedule).toEqual(beforeSchedule);
    const revision = saved.revision;
    const share = await (await request.post('/api/workspaces/schedule-test/share', { data: {} })).json();
    const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const viewer = await guest.newPage();
    try {
      await viewer.goto(share.url);
      await expect(viewer.locator('.task-group').first()).toHaveAttribute('data-category-id', 'build');
      await expect(viewer.locator('.reorder-handle')).toHaveCount(0);
      await expect(viewer.locator('.task-group[data-category-id="plan"] .task-row').first()).toHaveAttribute(
        'data-task-id',
        'demo-1',
      );
      await page.reload();
      await expect(page.locator('.task-group').first()).toHaveAttribute('data-category-id', 'build');
      await page.getByRole('button', { name: '일정표 메뉴' }).click();
      await page.getByRole('button', { name: '변경 내역', exact: true }).click();
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: '되돌리기', exact: true }).click();
      await expect(page.locator('.task-group').first()).toHaveAttribute('data-category-id', 'plan');
      const undone = await (await request.get(path)).json();
      expect(undone.revision).toBe(revision + 1);
      expect(undone.schedule).toEqual(beforeSchedule);
    } finally {
      await guest.close();
    }
  },
);

test(
  '표시 순서 드래그 저장 충돌 후 최신 날짜와 메모를 보존해 재적용',
  { tag: '@scenario-C286' },
  async ({ page, request }) => {
    const previous = await (await request.get(path)).json();
    const data = demoState().data;
    delete data.plan;
    expect((await request.put(path, { data: { revision: previous.revision, data } })).ok()).toBeTruthy();
    await page.goto('/workspace/schedule-test');
    const before = await (await request.get(path)).json();
    const handle = page.getByRole('button', { name: '방향 정리 업무 순서 이동', exact: true });
    const target = page.locator('.task-row[data-task-id="demo-1"]');
    const a = (await handle.boundingBox())!,
      b = (await target.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, b.y + b.height - 4, { steps: 10 });
    await expect(target).toHaveClass(/reorder-after/);
    const latest = createMovePlan(before.data, 'demo-3', ['frontend'])(before.schedule['demo-3'].end);
    latest.tasks[0].notes = '다른 탭의 메모';
    const concurrent = await request.put(path, { data: { revision: before.revision, data: latest } });
    expect(concurrent.ok()).toBeTruthy();
    const newest = await concurrent.json();
    await page.mouse.up();
    const recovery = page.getByRole('dialog', { name: '보관된 초안' });
    await expect(recovery).toBeVisible();
    await page.getByRole('button', { name: '최신 일정에서 다시 검토' }).click();
    await page.getByRole('button', { name: '초안 적용', exact: true }).click();
    await expect(recovery).toHaveCount(0);
    const saved = await (await request.get(path)).json();
    expect(saved.schedule).toEqual(newest.schedule);
    expect(saved.data.tasks.find((task: { id: string }) => task.id === 'demo-0').notes).toBe('다른 탭의 메모');
    expect(saved.data.tasks.slice(0, 2).map((task: { id: string }) => task.id)).toEqual(['demo-1', 'demo-0']);
  },
);
