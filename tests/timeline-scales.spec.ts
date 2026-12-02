import { test, expect } from '@playwright/test';
import { timelineDays, timelineEnd } from '../src/calendar';
import { timelineScale, timelineHeadings } from '../src/timelineScale';
import { taskBars } from '../src/taskBars';
import { scaleBoard } from './scaleFixture';

for (const [zoom, end, count, width] of [
  [42, '2027-06-30', 195, 8190],
  [26, '2027-06-30', 195, 5070],
  [60, '2027-06-30', 195, 11700],
  [12, '2027-09-30', 261, 3132],
  [4, '2028-09-30', 522, 2088],
  [2, '2029-09-30', 782, 1564],
] as const)
  test(`범위·평일·트랙 폭 손 계산 ${zoom}`, { tag: '@scenario-C501' }, () => {
    const months = timelineScale(zoom).months,
      days = timelineDays('2026-10-01', '2026-10-14', months);
    expect(timelineEnd('2026-10-01', '2026-10-14', months)).toBe(end);
    expect(days).toHaveLength(count);
    expect(days.length * zoom).toBe(width);
    expect(days).toContain('2026-10-09');
  });

test('머리글과 범위 경계의 평일 폭', { tag: '@scenario-C502' }, () => {
  const days = timelineDays('2026-10-01', '2026-10-14', 36);
  const weeks = timelineHeadings(days, 12);
  expect(weeks.top[0]).toMatchObject({ label: '2026년 10월', count: 22 });
  expect(weeks.bottom.slice(0, 2)).toMatchObject([
    { label: '10/1', count: 2 },
    { label: '10/5', count: 5 },
  ]);
  expect(
    timelineHeadings(days, 4)
      .bottom.slice(0, 3)
      .map(x => x.count * 4),
  ).toEqual([88, 84, 92]);
  expect(timelineHeadings(days, 2).bottom[0]).toMatchObject({ label: '2026년 4분기', count: 66 });
  const next = timelineDays('2027-01-01', '2026-10-14', 36);
  expect(next).toHaveLength(782);
  expect(next.at(-1)).toBe('2029-12-31');
  expect(timelineHeadings(next, 2).bottom[0].count * 2).toBe(128);
  const clipped = timelineHeadings(timelineDays('2026-11-01', '2026-10-14', 36), 2);
  expect(clipped.bottom[0].count).toBe(44);
  expect(clipped.bottom.at(-1)?.count).toBe(23);
  expect(timelineEnd('2100-12-01', '2100-12-01', 36)).toBe('2100-12-31');
  expect(timelineDays('2100-12-01', '2100-12-01', 36).at(-1)).toBe('2100-12-31');
  expect(timelineEnd('2026-08-01', '2026-10-14', 12)).toBe('2027-09-30');
});

test('거친 막대는 휴무 사이를 잇고 투입일·원본을 보존한다', { tag: '@scenario-C503' }, () => {
  const board = scaleBoard(),
    task = board.tasks[1],
    before = structuredClone(board);
  const scheduled = {
    start: '2026-10-05',
    end: '2026-10-12',
    dates: ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-12'],
  };
  const indexes = new Map(timelineDays('2026-10-01', '2026-10-14', 36).map((d, i) => [d, i]));
  expect(taskBars(task, scheduled, indexes).segments.map(x => [x.start, x.length])).toEqual([
    [2, 4],
    [7, 1],
  ]);
  expect(taskBars(task, scheduled, indexes, undefined, true).segments).toEqual([
    { start: 2, length: 6, personIds: ['p'], lane: 0, workdays: 5 },
  ]);
  expect(board).toEqual(before);
  const middle = new Map(['2026-10-09'].map((d, i) => [d, i]));
  expect(taskBars(task, scheduled, middle, undefined, true).segments[0]).toMatchObject({
    start: 0,
    length: 1,
    workdays: 0,
  });
});
