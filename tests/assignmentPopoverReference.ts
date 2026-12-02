import { expect, type Page, type APIRequestContext } from '@playwright/test';
import { createOwnedWorkspace } from './productHelpers';
import type { Board, BoardState } from '../src/types';

// Independent reference: exercise the existing assignment UI in a second workspace.
// Do not calculate its expected result with the inline editing implementation.
export async function popoverSchedule(
  page: Page,
  request: APIRequestContext,
  board: Board,
  change: { duration?: number; date?: string },
) {
  const space = await createOwnedWorkspace(request, '배정 팝오버 대조');
  const url = `/api/state?workspace=${space.workspaceId}`;
  const original: BoardState = await (await request.get(url)).json();
  expect((await request.put(url, { data: { revision: original.revision, data: board } })).ok()).toBeTruthy();
  const context = await page
    .context()
    .browser()!
    .newContext({
      baseURL: new URL(page.url()).origin,
      storageState: await request.storageState(),
      viewport: { width: 1440, height: 1000 },
    });
  try {
    const reference = await context.newPage();
    await reference.clock.setFixedTime(new Date('2026-10-08T12:00:00+09:00'));
    await reference.goto(`/workspace/${space.workspaceId}`);
    await reference.getByRole('button', { name: 'B 배정 변경', exact: true }).click();
    const popover = reference.getByRole('dialog');
    if (change.duration !== undefined)
      await popover.getByLabel('작업 기간 (근무일)', { exact: true }).fill(String(change.duration));
    if (change.date !== undefined) {
      await popover.locator('.assignment-advanced > summary').click();
      await popover.getByLabel('시작일', { exact: true }).fill(change.date);
    }
    await popover.getByRole('button', { name: '배정 변경', exact: true }).click();
    await expect(popover).toHaveCount(0);
    const saved: BoardState = await (await request.get(url)).json();
    expect(saved.revision).toBe(original.revision + 2);
    return saved.schedule;
  } finally {
    await context.close();
  }
}
