import { limits } from './boardContract';
import { calculateSchedule, editIndependentAssignments, independentTask } from './scheduling';
import {
  addDays,
  day,
  iso,
  hasAssignment,
  participationFor,
  personTaskDates,
  scheduleAbsences,
  isWeekend,
  type Board,
} from './types';

export function rangeWorkDates(board: Board, start: string, end: string, personId?: string): string[] {
  if (
    start > end ||
    start < '2000-01-01' ||
    end > '2100-12-31' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
    !Number.isFinite(day(start).getTime()) ||
    !Number.isFinite(day(end).getTime()) ||
    iso(day(start)) !== start ||
    iso(day(end)) !== end
  )
    throw new Error('올바른 날짜 범위를 선택해 주세요.');
  const holidays = new Set(board.holidays.map(h => h.date));
  const leaves = scheduleAbsences(board).filter(l => l.personId === personId);
  const dates: string[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    if (!isWeekend(date) && !holidays.has(date) && !leaves.some(l => l.start <= date && date <= l.end))
      dates.push(date);
  }
  return dates;
}

export function assignDateRange(board: Board, taskId: string, people: string[], start: string, end: string): Board {
  let task = board.tasks.find(t => t.id === taskId);
  if (
    !task ||
    !people.length ||
    new Set(people).size !== people.length ||
    people.some(id => !board.people.some(p => p.id === id))
  )
    throw new Error('배정할 담당자를 선택해 주세요.');
  const ranges = people.map(personId => ({ personId, dates: rangeWorkDates(board, start, end, personId) }));
  if (ranges.some(r => r.dates.length < 1 || r.dates.length > limits.duration))
    throw new Error(`담당자별로 일할 수 있는 날이 1~${limits.duration}일인 구간을 선택해 주세요.`);
  if (hasAssignment(task) && !task.allocations) {
    board = independentTask(board, taskId);
    task = board.tasks.find(t => t.id === taskId)!;
  }
  const schedule = calculateSchedule(board)[taskId];
  const kept = task.assigneeIds
    .filter(id => !people.includes(id))
    .map(personId => ({
      personId,
      days: participationFor(task, personId).days,
      date: personTaskDates(task!, schedule, personId)[0],
    }));
  const inputs = [...kept, ...ranges.map(r => ({ personId: r.personId, days: r.dates.length, date: r.dates[0] }))];
  let next = editIndependentAssignments(board, taskId, inputs, people);
  // Preserve lane order when changing someone already assigned to the task.
  const ordered = [...task.assigneeIds, ...people.filter(id => !task!.assigneeIds.includes(id))];
  next = { ...next, tasks: next.tasks.map(t => (t.id === taskId ? { ...t, assigneeIds: ordered } : t)) };
  const result = calculateSchedule(next)[taskId];
  if (
    ranges.some(
      r =>
        personTaskDates(
          next.tasks.find(t => t.id === taskId)!,
          result,
          r.personId,
        ).join() !== r.dates.join(),
    )
  )
    throw new Error('선택한 날짜에 배치할 수 없어 저장하지 않았어요.');
  return next;
}
