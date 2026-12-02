import { expect, type Page } from '@playwright/test';
import { personTaskDates, type Board } from '../src/types';
import { calculateSchedule } from '../src/scheduling';

export const formActions = ['duration', 'date', 'first', 'last', 'unassign', 'delete', 'member', 'handoff'];

// Invariants alone also accept an unchanged board. Verify the requested effect
// before checking unrelated people and undo, in both demo and saved workspaces.
export function assertFormOutcome(before: Board, after: Board, action: string) {
  const task = after.tasks.find(t => t.id === 'demo-3');
  const schedule = calculateSchedule(after);
  if (action === 'delete') {
    expect(after.tasks.map(t => t.id)).toEqual(before.tasks.filter(t => t.id !== 'demo-3').map(t => t.id));
    expect(schedule['demo-3']).toBeUndefined();
  } else if (action === 'member' || action === 'handoff') {
    expect(after.people.map(p => p.id)).toEqual(before.people.filter(p => p.id !== 'frontend').map(p => p.id));
    for (const original of before.tasks.filter(t => t.assigneeIds.includes('frontend'))) {
      const updated = after.tasks.find(t => t.id === original.id)!;
      expect(updated.assigneeIds).not.toContain('frontend');
      // The removal dialog explicitly transfers solo work; collaborators on
      // shared work continue without adding the replacement to that work.
      expect(updated.assigneeIds).toEqual(
        action === 'handoff' && original.assigneeIds.length === 1
          ? ['backend']
          : original.assigneeIds.filter(id => id !== 'frontend'),
      );
    }
  } else if (action === 'unassign') {
    expect(task!.assigneeIds).toEqual([]);
    expect(schedule['demo-3']).toBeUndefined();
  } else {
    const dates = personTaskDates(task!, schedule['demo-3'], 'frontend');
    if (action === 'duration' || action === 'date') expect(dates).toHaveLength(7);
    if (action === 'date') expect(dates[0]).toBe('2026-09-15');
    if (action === 'first' || action === 'last') {
      const peers = after.tasks
        .filter(t => t.id !== 'demo-3')
        .flatMap(t => personTaskDates(t, schedule[t.id], 'frontend'))
        .sort();
      expect(peers.length).toBeGreaterThan(0);
      expect(action === 'first' ? dates.at(-1)! < peers[0] : dates[0] > peers.at(-1)!).toBe(true);
    }
  }
}

export async function snapshot(page: Page): Promise<Board> {
  await page.getByRole('button', { name: '내보내기', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: /전체 데이터 백업/ }).click();
  const stream = await (await pending).createReadStream();
  let json = '';
  for await (const chunk of stream!) json += chunk.toString();
  return JSON.parse(json);
}

export async function exerciseForm(page: Page, action: string) {
  const row = page.locator('.task-row[data-task-id="demo-3"]');
  if (action === 'member' || action === 'handoff') {
    await page.getByRole('button', { name: '담당자 관리', exact: true }).click();
    await page.getByRole('button', { name: '프론트엔드 삭제', exact: true }).click();
    if (action === 'handoff') await page.getByLabel('업무를 넘길 담당자', { exact: true }).selectOption('backend');
    await page.getByRole('button', { name: '제거 적용', exact: true }).click();
    await page.getByRole('button', { name: '저장', exact: true }).click();
  } else if (action === 'delete') {
    await row.locator('.task-details-button').click();
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: '삭제', exact: true }).click();
  } else {
    await row.locator('.task-assignment-button').click();
    if (action === 'unassign') await page.getByRole('button', { name: '배정 해제', exact: true }).click();
    else {
      if (action === 'duration' || action === 'date')
        await page.getByLabel('작업 기간 (근무일)', { exact: true }).fill('7');
      if (['date', 'first', 'last'].includes(action)) {
        await page.locator('.assignment-advanced summary').click();
        if (action === 'date') await page.getByRole('dialog').getByLabel('시작일', { exact: true }).fill('2026-09-15');
        else
          await page
            .getByRole('combobox', { name: /담당자 작업 순서/ })
            .selectOption(action === 'first' ? '__first' : '__end');
      }
      await page.getByRole('button', { name: '배정 변경', exact: true }).click();
    }
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
