import { expect, type Page, type APIRequestContext } from '@playwright/test';
import { timelineDays } from '../src/calendar';
import type { Board, BoardState } from '../src/types';
export const fixture = (): Board => ({
  name: '일괄·범위 배정',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '김하늘', color: '#D5A83C' },
    { id: 'b', name: '이도윤', color: '#AA79D9' },
    { id: 'c', name: '최지우', color: '#5B8DEF' },
  ],
  categories: [{ id: 'cat', name: '공통' }],
  tasks: [
    {
      id: 'pending',
      title: '새 업무',
      code: '',
      type: 'BE',
      categoryId: 'cat',
      assigneeIds: [],
      duration: null,
      earliestStart: '',
      notes: '남길 메모',
    },
    {
      id: 'a-work',
      title: '김하늘 기존 업무',
      code: '',
      type: 'BE',
      categoryId: 'cat',
      assigneeIds: ['a'],
      duration: 10,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'b-work',
      title: '이도윤 기존 업무',
      code: '',
      type: 'BE',
      categoryId: 'cat',
      assigneeIds: ['b'],
      duration: 5,
      earliestStart: '',
      notes: '',
    },
    {
      id: 'c-work',
      title: '최지우 기존 업무',
      code: '',
      type: 'BE',
      categoryId: 'cat',
      assigneeIds: ['c'],
      duration: 4,
      earliestStart: '',
      notes: '',
    },
  ],
  leaves: [],
  holidays: [],
  isExample: false,
});
export const state = async (request: APIRequestContext): Promise<BoardState> => {
  const response = await request.get('/api/state?workspace=schedule-test');
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
};
export async function write(request: APIRequestContext, data: Board) {
  const old = await state(request);
  const r = await request.put('/api/state?workspace=schedule-test', { data: { revision: old.revision, data } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return state(request);
}
export const row = (page: Page, id = 'pending') => page.locator(`.task-row[data-task-id="${id}"]`).first();
export async function selectRange(page: Page, id: string, start: string, end: string, zoom = 42, release = true) {
  const dates = timelineDays('2026-09-01', '2026-09-11'),
    index = dates.indexOf(start),
    to = dates.indexOf(end);
  const track = row(page, id).locator('.task-track');
  await track.scrollIntoViewIfNeeded();
  const left = await page
    .locator('.sticky-info')
    .first()
    .evaluate(e => e.getBoundingClientRect().width);
  const width = page.viewportSize()!.width - left;
  await page.locator('.timeline').evaluate(
    (e, { index, zoom, width }) => {
      e.scrollLeft = Math.max(0, index * zoom - width / 3);
    },
    { index, zoom, width },
  );
  const box = (await track.boundingBox())!,
    x = box.x + index * zoom + zoom / 2,
    y = box.y + 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (index !== to) await page.mouse.move(x + (to - index) * zoom, y, { steps: 12 });
  if (release) await page.mouse.up();
}
export async function assignPeople(page: Page, names: string[]) {
  for (const name of names) await page.getByRole('checkbox', { name, exact: true }).check();
  await page.getByRole('button', { name: '이 구간에 배정', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
}
