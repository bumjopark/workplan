import { expect, type APIRequestContext, type Page } from '@playwright/test';
import type { DocumentData, DocumentRow, ProjectDocument } from '../src/projectDocuments';
import type { Board } from '../src/types';
import { baselineBoard } from './baselineFixture';
import { createOwnedWorkspace, openWbsDocuments, openEffortDocuments } from './productHelpers';

export function legacyBoard(): Board {
  return baselineBoard();
}
export function legacyData(kind: 'wbs' | 'effort' = 'wbs'): DocumentData {
  const row = (id: string, title: string, patch: Partial<DocumentRow> = {}): DocumentRow => ({
    id,
    title,
    targetId: id,
    parentId: null,
    role: '',
    start: '',
    end: '',
    notes: '보관 메모',
    personId: null,
    days: null,
    taskIds: [],
    values: {},
    source: null,
    owner: '',
    deliverable: '',
    acceptance: '',
    ...patch,
  });
  return {
    kind,
    title: kind === 'wbs' ? 'D 이전 협의안' : 'E 이전 공수안',
    note: '예전에 저장한 설명',
    months: kind === 'effort' ? ['2026-10', '2026-11'] : [],
    hoursPerMonth: 160,
    sourceRevision: 1,
    sourceDate: '2026-10-01',
    rows:
      kind === 'wbs'
        ? [
            row('group', '출시 범위'),
            row('doc-a', '협의된 업무 A', {
              parentId: 'group',
              targetId: 'A',
              taskIds: ['A'],
              personId: 'p',
              role: '민수',
              start: '2026-10-07',
              end: '2026-10-14',
              days: 5,
              owner: '제품 책임',
              deliverable: '검증 산출물',
              acceptance: '필수 검사 통과',
              source: { title: '업무 A', role: '민수', start: '2026-10-05', end: '2026-10-12', values: {} },
            }),
            row('doc-b', '추가 검토', {
              parentId: 'group',
              targetId: 'imported-b',
              personId: null,
              days: null,
              deliverable: '검토 문서',
            }),
          ]
        : [
            row('person-p', '민수', {
              personId: 'p',
              role: '개발',
              values: { '2026-10': 375 },
              source: { title: '민수', role: '개발', start: '', end: '', values: { '2026-10': 250, '2026-11': 0 } },
            }),
          ],
  };
}
export async function seedLegacy(
  request: APIRequestContext,
  workspace: string,
  data = legacyData(),
  options: { id?: string; revision?: number; status?: 'draft' | 'final'; shareToken?: string } = {},
) {
  const response = await request.post('/__test/documents', { data: { workspace, data, ...options } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json() as Promise<ProjectDocument>;
}
export async function legacyOwner(page: Page, kind: 'wbs' | 'effort' = 'wbs') {
  const initial = await createOwnedWorkspace(page.request, '이전 자료 검증');
  const workspace = initial.workspaceId as string;
  const saved = await page.request.put(`/api/state?workspace=${workspace}`, {
    data: { revision: initial.revision, data: legacyBoard() },
  });
  expect(saved.ok()).toBeTruthy();
  const document = await seedLegacy(page.request, workspace, legacyData(kind));
  await page.goto(`/workspace/${workspace}`);
  await openLegacy(page, kind, document.data.title);
  return { workspace, document, base: `/api/workspaces/${workspace}/documents`, state: await saved.json() };
}
export async function openLegacy(page: Page, kind: 'wbs' | 'effort', title: string) {
  if (kind === 'wbs') await openWbsDocuments(page);
  else await openEffortDocuments(page);
  await page.locator('.document-list button').filter({ hasText: title }).click();
  await expect(page.locator('.document-title h3')).toHaveText(title);
}
