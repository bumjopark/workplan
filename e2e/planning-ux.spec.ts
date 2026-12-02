import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from '../tests/productHelpers';
import { auditBoard } from '../tests/coreAuditFixtures';
import { personTaskDates, type BoardState } from '../src/types';

async function owner(page: Page, kind = 'partial') {
  await loginOwner(page.request);
  const response = await page.request.post('/api/workspaces', {
    data: { name: '실무 계획 검토', startDate: '2026-09-14' },
  });
  const state = await response.json(),
    workspace: string = state.workspaceId;
  const seeded = await page.request.put(`/api/state?workspace=${workspace}`, {
    data: { revision: state.revision, data: auditBoard(kind) },
  });
  expect(seeded.ok()).toBe(true);
  await page.goto(`/workspace/${workspace}`);
  return { workspace, state: (await seeded.json()) as BoardState };
}
async function noPageOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

test(
  '인력·공수는 개인별 배정 날짜·휴무 사유·입력 미리보기와 취소를 표시한다',
  { tag: '@scenario-C266' },
  async ({ page }, info) => {
    const { state, workspace } = await owner(page, 'partial');
    await page.getByRole('tab', { name: '인력·공수', exact: true }).click();
    const person = state.data.people.find(p => p.id === 'backend')!,
      task = state.data.tasks[0];
    await page.getByLabel('인력·공수 담당자', { exact: true }).selectOption(person.id);
    const dates = personTaskDates(task, state.schedule[task.id], person.id);
    const row = page.locator('.workload-person tbody tr').filter({ hasText: task.title });
    await expect(row).toContainText(`${dates[0]} ~ ${dates.at(-1)}`);
    await expect(row).toContainText(`실제 배정 ${dates.length}일`);
    await page.getByLabel(`${task.title} ${person.name} 투입률`, { exact: true }).fill('50');
    await expect(page.getByText('저장 전 미리보기', { exact: true })).toBeVisible();
    const cell = page
      .locator('.workload-grid')
      .getByRole('button', { name: `${person.name} ${dates[0]} 4시간 배정, 8시간 가능`, exact: true });
    await expect(cell).toBeVisible();
    await cell.click();
    await expect(page.getByRole('button', { name: '전체 배정 보기' })).toBeVisible();
    await page.getByRole('button', { name: '투입량 입력 취소', exact: true }).click();
    await expect(
      page
        .locator('.workload-grid')
        .getByRole('button', { name: `${person.name} ${dates[0]} 8시간 배정, 8시간 가능`, exact: true }),
    ).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: info.outputPath('workload-desktop.png') });
    const after = await (await page.request.get(`/api/state?workspace=${workspace}`)).json();
    expect(after.revision).toBe(state.revision);
  },
);

test(
  '설치 첫 화면과 소유자 로그인 화면도 모바일에서 페이지가 넘치지 않는다',
  { tag: '@scenario-C268' },
  async ({ page }, info) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      for (const route of ['/', '/login']) {
        await page.goto(route);
        await noPageOverflow(page);
        await expect(page.locator('h1').first()).toBeVisible();
        await page.screenshot({
          animations: 'disabled',
          path: info.outputPath(`${width}-${route.replaceAll('/', '') || 'landing'}.png`),
          fullPage: true,
        });
      }
    }
  },
);

test(
  '내 공간·일정·주요 설정 창의 데스크톱과 모바일 표현을 확인한다',
  { tag: '@scenario-C269' },
  async ({ page }, info) => {
    const { workspace, state } = await owner(page);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await page.goto('/app');
      const workspaceLink = page.locator(`a[href="/workspace/${workspace}"]`);
      await expect(workspaceLink).toHaveAccessibleName('일정표 열기');
      await expect(workspaceLink).toBeVisible();
      const card = page.getByRole('article').filter({ has: workspaceLink });
      const deleteButton = card
        .locator('.workspace-card-top')
        .getByRole('button', { name: '워크스페이스 삭제', exact: true });
      await expect(deleteButton).toBeVisible();
      await expect(deleteButton).toHaveAttribute('title', '워크스페이스 삭제');
      await expect(deleteButton.locator('svg')).toHaveAttribute('aria-hidden', 'true');
      const cardBox = (await card.boundingBox())!;
      const deleteBox = (await deleteButton.boundingBox())!;
      const linkBox = (await workspaceLink.boundingBox())!;
      const rightInset = cardBox.x + cardBox.width - (deleteBox.x + deleteBox.width);
      expect(rightInset).toBeGreaterThanOrEqual(0);
      expect(rightInset).toBeLessThanOrEqual(36);
      expect(deleteBox.width).toBeGreaterThanOrEqual(40);
      expect(deleteBox.height).toBeGreaterThanOrEqual(40);
      expect(linkBox.y - (deleteBox.y + deleteBox.height)).toBeGreaterThanOrEqual(40);
      await noPageOverflow(page);
      await page.screenshot({ animations: 'disabled', path: info.outputPath(`dashboard-${width}.png`) });
      await card.screenshot({ animations: 'disabled', path: info.outputPath(`card-${width}.png`) });
      await deleteButton.click();
      const deleteDialog = page.getByRole('dialog', { name: '워크스페이스 삭제', exact: true });
      await expect(deleteDialog).toBeVisible();
      await deleteDialog.getByRole('button', { name: '돌아가기', exact: true }).click();
      await expect(deleteDialog).toBeHidden();
      await expect(card).toBeVisible();
      await page.goto(`/workspace/${workspace}`);
      await expect(page.locator('.timeline')).toBeVisible();
      await page.screenshot({ animations: 'disabled', path: info.outputPath(`schedule-${width}.png`) });
      for (const name of ['팀원 관리', '휴가 관리', '프로젝트 설정', '변경 내역', '사용 안내']) {
        await page.getByRole('button', { name: '일정표 메뉴', exact: true }).click();
        await page.getByRole('button', { name, exact: name !== '휴가 관리' }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await noPageOverflow(page);
        await page.screenshot({ animations: 'disabled', path: info.outputPath(`${name}-${width}.png`) });
        await dialog.getByRole('button', { name: '닫기', exact: true }).first().click();
      }
      for (const name of ['업무 추가', '공유']) {
        await page.getByRole('button', { name, exact: true }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await noPageOverflow(page);
        await page.screenshot({ animations: 'disabled', path: info.outputPath(`${name}-${width}.png`) });
        await dialog.getByRole('button', { name: '닫기', exact: true }).first().click();
      }
    }
    const after = await (await page.request.get(`/api/state?workspace=${workspace}`)).json();
    expect(after.data).toEqual(state.data);
  },
);
