import contract from '../shared/project_contract.json' with { type: 'json' };
import { addDays, personTaskDates, isWeekend, type Board, type BoardState } from './types';

export type LoadEntry = {
  taskId: string;
  personId: string;
  date: string;
  percent: number | null;
  minutes: number | null;
};
type LoadDay = { date: string; capacity: number; minutes: number; unknown: boolean; entries: LoadEntry[] };

export function loadSummary(days: LoadDay[]) {
  const minutes = days.reduce((sum, day) => sum + day.minutes, 0);
  const capacity = days.reduce((sum, day) => sum + day.capacity, 0);
  return {
    minutes,
    capacity,
    percent: capacity > 0 ? (minutes / capacity) * 100 : null,
    unknown: days.filter(day => day.unknown).length,
    over: days.filter(day => day.minutes > day.capacity).length,
  };
}
export const formatHours = (minutes: number) => (minutes / 60).toLocaleString('ko-KR', { maximumFractionDigits: 2 });

export function absenceReasons(board: Board, personId: string, date: string): string[] {
  return [
    ...(isWeekend(date) ? ['주말'] : []),
    ...board.holidays.filter(h => h.date === date).map(h => `공통 휴무 · ${h.name}`),
    ...board.leaves
      .filter(l => l.personId === personId && l.start <= date && date <= l.end)
      .map(l => `휴가 · ${l.label}${l.reschedule === false ? ' (일정 유지)' : ''}`),
    ...(board.reservedTimes ?? [])
      .filter(l => l.personId === personId && l.start <= date && date <= l.end)
      .map(l => `비워 두기 · ${l.label}`),
  ];
}

// Dates come exclusively from the schedule engine. Ratios never reschedule work.
export function workload(
  state: Pick<BoardState, 'data' | 'schedule'>,
  scope: { from?: string; to?: string; personId?: string; months?: string[] } = {},
): LoadEntry[] {
  const { data: board, schedule } = state;
  const entries: { taskId: string; personId: string; date: string }[] = [];
  for (const task of board.tasks)
    for (const personId of task.assigneeIds) {
      if (scope.personId && scope.personId !== personId) continue;
      for (const date of personTaskDates(task, schedule[task.id], personId)) {
        if (
          (scope.from && date < scope.from) ||
          (scope.to && date > scope.to) ||
          (scope.months && !scope.months.includes(date.slice(0, 7)))
        )
          continue;
        if (entries.length >= contract.maxLoadEntries)
          throw new Error('표시할 배정이 많아요. 담당자 한 명을 선택하거나 기간을 줄여 주세요.');
        entries.push({ taskId: task.id, personId, date });
      }
    }
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const key = `${entry.personId}:${entry.date}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const people = new Map(board.people.map(p => [p.id, p]));
  const tasks = new Map(board.tasks.map(t => [t.id, t]));
  return entries.map(entry => {
    const task = tasks.get(entry.taskId)!;
    // Legacy overlapping dates have no stated division of time. Do not invent one.
    const percent =
      task.load?.[entry.personId] ?? ((counts.get(`${entry.personId}:${entry.date}`) ?? 0) > 1 ? null : 100);
    return {
      ...entry,
      percent,
      minutes:
        percent === null
          ? null
          : ((people.get(entry.personId)?.dailyMinutes ?? contract.defaultDailyMinutes) * percent) / 100,
    };
  });
}

export function personLoadDays(
  board: Board,
  entries: LoadEntry[],
  personId: string,
  from: string,
  to: string,
): LoadDay[] {
  const person = board.people.find(p => p.id === personId);
  const holidays = new Set(board.holidays.map(h => h.date));
  const away = [...board.leaves, ...(board.reservedTimes ?? [])].filter(l => l.personId === personId);
  const byDate = new Map<string, LoadEntry[]>();
  for (const entry of entries)
    if (entry.personId === personId) byDate.set(entry.date, [...(byDate.get(entry.date) ?? []), entry]);
  const result: LoadDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const off = isWeekend(date) || holidays.has(date) || away.some(l => l.start <= date && date <= l.end);
    const items = byDate.get(date) ?? [];
    result.push({
      date,
      capacity: off ? 0 : (person?.dailyMinutes ?? contract.defaultDailyMinutes),
      minutes: items.reduce((sum, e) => sum + (e.minutes ?? 0), 0),
      unknown: items.some(e => e.minutes === null),
      entries: items,
    });
  }
  return result;
}

export function monthlyMM(
  entries: LoadEntry[],
  personId: string,
  months: string[],
  hoursPerMonth: number,
): Record<string, number | null> {
  if (!Number.isInteger(hoursPerMonth) || hoursPerMonth < 1 || hoursPerMonth > 1000)
    throw new Error('월 환산 시간은 1~1000 사이의 정수로 입력해 주세요.');
  const relevant = entries.filter(e => e.personId === personId && months.includes(e.date.slice(0, 7)));
  return Object.fromEntries(
    months.map(month => [
      month,
      relevant.some(e => e.date.startsWith(month) && e.minutes === null)
        ? null
        : Math.round(
            (relevant.filter(e => e.date.startsWith(month)).reduce((sum, e) => sum + (e.minutes ?? 0), 0) /
              (hoursPerMonth * 60)) *
              1000,
          ),
    ]),
  );
}
