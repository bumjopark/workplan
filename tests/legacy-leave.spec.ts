import { state, write } from './rangeTestHelpers';
import { test, expect } from './scheduleFixtures';
import { calculateSchedule } from '../src/scheduling';
import { type Board } from '../src/types';
import { withLeaves } from '../src/calendar';
import { assertSchedule, assertOthersUnchanged } from './scheduleInvariants';
import { dragHeader } from './productHelpers';
const fixture = (): Board => ({
  name: '공동 배정 휴가 검증',
  startDate: '2026-09-07',
  people: [
    { id: 'a', name: '김하늘', color: '#D19B62' },
    { id: 'b', name: '이도윤', color: '#5B8DEF' },
    { id: 'c', name: '최지우', color: '#43A58F' },
  ],
  categories: [{ id: 'general', name: '업무' }],
  tasks: [
    {
      id: 'shared',
      title: '공동 업무',
      categoryId: 'general',
      assigneeIds: ['a', 'b', 'c'],
      duration: 3,
      earliestStart: '',
      participation: [{ personId: 'c', startDay: 3, days: 1 }],
      code: '',
      notes: '',
      type: '기타',
    },
    ...['a', 'b', 'c'].map(id => ({
      id: 'next-' + id,
      title: id + ' 후속 업무',
      categoryId: 'general',
      assigneeIds: [id],
      duration: 2,
      earliestStart: '',
      code: '',
      notes: '',
      type: '기타',
    })),
  ],
  leaves: [],
  holidays: [],
  isExample: false,
});
for (const mode of ['drag', 'direct', 'day'])
  test(
    `이전 공동·부분 배정의 ${mode} 휴가는 선택한 담당자만 조정하고 삭제·undo 보존`,
    { tag: '@scenario-C078' },
    async ({ page, request }) => {
      await write(request, fixture());
      const before = await state(request);
      await page.clock.setFixedTime(new Date('2026-09-10T12:00:00'));
      await page.goto('/workspace/schedule-test');
      if (mode === 'day') {
        await page.locator('.vacation-day[data-date="2026-09-09"]').click();
        await page.getByRole('checkbox', { name: '최지우', exact: true }).check();
        await page.getByRole('button', { name: '적용', exact: true }).click();
      } else {
        await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
        await page.getByLabel('타임라인 조정 담당자').selectOption('c');
        if (mode === 'direct') {
          await page.getByRole('button', { name: '날짜로 입력', exact: true }).click();
          await page.getByRole('dialog').getByLabel('시작일', { exact: true }).fill('2026-09-09');
          await page.getByRole('dialog').getByLabel('종료일', { exact: true }).fill('2026-09-09');
          await page.getByRole('button', { name: '휴가 저장', exact: true }).click();
        } else {
          await dragHeader(page, '2026-09-08', '2026-09-09');
          await page.getByRole('button', { name: '휴가 확정', exact: true }).click();
        }
      }
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
      await expect(page.locator('.sync-status')).toHaveText('저장됨');
      const after = await state(request);
      assertSchedule(after.data, after.schedule);
      assertOthersUnchanged(before.data, after.data, ['c']);
      expect(after.schedule.shared.personDates!.c).toEqual(['2026-09-10']);
      expect(after.data.tasks[0].allocations?.find(a => a.assigneeIds[0] === 'c')?.duration).toBe(1);
      await page.getByRole('button', { name: '휴가 등록', exact: true }).click();
      await page.getByLabel('타임라인 조정 담당자').selectOption('c');
      await page.getByLabel('기존 휴가 선택').selectOption(after.data.leaves[0].id);
      await page.getByRole('button', { name: '구간 해제', exact: true }).click();
      await page.getByRole('button', { name: '휴가 해제 확정', exact: true }).click();
      await expect(page.locator('.person-adjust-toolbar')).toHaveCount(0);
      const removed = await state(request);
      assertOthersUnchanged(before.data, removed.data, ['c']);
      expect(removed.schedule.shared.personDates!.c).toEqual(['2026-09-09']);
      await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
      await expect(page.locator('.sync-status')).toHaveText('저장됨');
      expect((await state(request)).data).toEqual(after.data);
      await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
      await expect(page.locator('.sync-status')).toHaveText('저장됨');
      expect((await state(request)).data).toEqual(before.data);
    },
  );

test('일정 유지 휴가·이름 수정은 공동 배정을 변환하지 않고 날짜를 보존', async () => {
  const board = fixture(),
    leave = { id: 'leave', personId: 'c', start: '2026-09-09', end: '2026-09-09', label: '표시만', reschedule: false };
  const next = withLeaves(board, [leave]);
  expect(next.tasks).toEqual(board.tasks);
  expect(calculateSchedule(next)).toEqual(calculateSchedule(board));
  const renamed = withLeaves({ ...board, leaves: [{ ...leave, reschedule: true }] }, [
    { ...leave, reschedule: true, label: '이름 변경' },
  ]);
  expect(renamed.tasks).toEqual(board.tasks);
});
