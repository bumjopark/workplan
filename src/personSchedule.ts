import { limits } from './boardContract';
import * as core from './coreScheduling';
import { calculateSchedule, expandedBoard, independentTasks, reconcilePlan } from './scheduling';
import { rangeWorkDates } from './rangeAssignment';
import {
  addDays,
  hasAssignment,
  personTaskDates,
  scheduleAbsences,
  isWeekend,
  type Board,
  type PlanPart,
  type ReservedTime,
} from './types';

export function withReservedTimes(board: Board, reservedTimes: ReservedTime[]): Board {
  if (reservedTimes.length > limits.reservedTimes)
    throw new Error(`비워 두기 구간은 최대 ${limits.reservedTimes.toLocaleString('ko-KR')}개입니다.`);
  const ids = new Set<string>();
  const people = new Set(board.people.map(p => p.id));
  const byPerson = new Map<string, ReservedTime[]>();
  for (const item of reservedTimes) {
    if (!people.has(item.personId) || ids.has(item.id)) throw new Error('비워 둘 담당자와 구간을 확인해 주세요.');
    ids.add(item.id);
    rangeWorkDates(board, item.start, item.end);
    if (item.end > addDays(item.start, limits.calendarSpan))
      throw new Error(`비워 두기 종료일은 시작일에서 ${limits.calendarSpan}일 이내로 지정해 주세요.`);
    if (!item.label.trim() || item.label.length > 80) throw new Error('메모는 1~80자로 입력해 주세요.');
    const ranges = byPerson.get(item.personId) ?? [];
    ranges.push(item);
    byPerson.set(item.personId, ranges);
  }
  for (const ranges of byPerson.values()) {
    ranges.sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < ranges.length; i++)
      if (ranges[i].start <= ranges[i - 1].end)
        throw new Error('이미 비워 둔 기간과 겹칩니다. 기존 구간을 수정해 주세요.');
  }
  const old = new Map((board.reservedTimes ?? []).map(r => [r.id, r]));
  const next = new Map(reservedTimes.map(r => [r.id, r]));
  const affected = new Set<string>();
  for (const id of new Set([...old.keys(), ...next.keys()])) {
    const before = old.get(id),
      after = next.get(id);
    if (before?.personId === after?.personId && before?.start === after?.start && before?.end === after?.end) continue;
    if (before) affected.add(before.personId);
    if (after) affected.add(after.personId);
  }
  if (!affected.size) return { ...board, reservedTimes };
  const converted = independentTasks(
    board,
    new Set(board.tasks.filter(t => t.assigneeIds.some(p => affected.has(p))).map(t => t.id)),
  );
  return reconcilePlan(converted, { ...converted, reservedTimes });
}

// Translate each selected person's usable-day coordinates in one plan. Shared
// legacy tasks are split once, so selecting two owners never moves a bar twice.
export function shiftPeopleSchedule(board: Board, shifts: { personId: string; days: number }[], from?: string): Board {
  const selected = new Set(shifts.map(s => s.personId));
  if (
    !shifts.length ||
    selected.size !== shifts.length ||
    shifts.some(s => !board.people.some(p => p.id === s.personId))
  )
    throw new Error('담당자를 선택해 주세요.');
  if (shifts.some(s => !Number.isInteger(s.days) || s.days < 1 || s.days > limits.duration))
    throw new Error(`미룰 기간은 1~${limits.duration} 업무일로 입력해 주세요.`);
  if (from) rangeWorkDates(board, from, from);
  const before = calculateSchedule(board);
  const converted = independentTasks(
    board,
    new Set(board.tasks.filter(t => hasAssignment(t) && t.assigneeIds.some(id => selected.has(id))).map(t => t.id)),
  );
  const raw = expandedBoard(converted),
    entries = core.planEntries(raw);
  const tasks = new Map(raw.tasks.map(t => [t.id, t]));
  const movementOrder = new Map(raw.tasks.map((t, i) => [t.id, i]));
  const byPerson = new Map<string, typeof entries>();
  const untouched: PlanPart[] = [];
  for (const entry of entries) {
    const owner = tasks.get(entry.part.taskId)!.assigneeIds.find(id => selected.has(id));
    if (owner) {
      const list = byPerson.get(owner) ?? [];
      list.push(entry);
      byPerson.set(owner, list);
    } else untouched.push({ ...entry.part, notBefore: entry.dates[0] });
  }
  const shifted: PlanPart[] = [],
    translations = new Map<string, (date: string) => string>();
  const holidays = new Set(board.holidays.map(h => h.date));
  const absences = scheduleAbsences(board);
  for (const { personId, days } of shifts) {
    try {
      const personEntries = byPerson.get(personId) ?? [];
      const allDates = personEntries
        .flatMap(e => e.dates)
        .filter(d => !from || d >= from)
        .sort();
      if (!allDates.length) throw new Error('이동할 배정 일정이 없어요.');
      const first = allDates[0],
        last = allDates.at(-1)!;
      const blocked = new Set(holidays);
      for (const item of absences.filter(r => r.personId === personId)) {
        for (let date = item.start; date <= item.end; date = addDays(date, 1)) blocked.add(date);
      }
      const usable = (date: string) => !isWeekend(date) && !blocked.has(date);
      const working: string[] = [],
        positions = new Map<string, number>();
      let remaining = days;
      for (let date = first; ; date = addDays(date, 1)) {
        if (date > '2100-12-31') throw new Error('이동한 일정이 2100년을 초과합니다.');
        if (!usable(date)) continue;
        positions.set(date, working.length);
        working.push(date);
        if (date > last && --remaining === 0) break;
      }
      const translated = (date: string) => (from && date < from ? date : working[positions.get(date)! + days]);
      translations.set(personId, translated);
      const moving = personEntries
        .flatMap(({ part, dates }) => dates.map(date => ({ taskId: part.taskId, date: translated(date) })))
        .sort(
          (a, b) =>
            (board.allowOverlap ? movementOrder.get(a.taskId)! - movementOrder.get(b.taskId)! : 0) ||
            a.date.localeCompare(b.date),
        );
      const nextUsable = (date: string) => {
        let next = addDays(date, 1);
        while (next <= '2100-12-31' && !usable(next)) next = addDays(next, 1);
        return next;
      };
      let previousDate = '';
      for (const item of moving) {
        const previous = shifted.at(-1);
        if (previous?.taskId === item.taskId && item.date === nextUsable(previousDate)) previous.days++;
        else shifted.push({ taskId: item.taskId, days: 1, notBefore: item.date });
        previousDate = item.date;
      }
    } catch (error) {
      throw new Error(
        `${board.people.find(p => p.id === personId)!.name}: ${error instanceof Error ? error.message : '이동할 일정을 확인해 주세요.'}`,
      );
    }
  }
  const next = { ...converted, plan: [...untouched, ...shifted] };
  if (next.plan.length > limits.plan)
    throw new Error(`분할 구간이 ${limits.plan.toLocaleString('ko-KR')}개를 초과해 한 번에 이동할 수 없어요.`);
  const after = calculateSchedule(next),
    afterTasks = new Map(next.tasks.map(t => [t.id, t]));
  for (const task of board.tasks.filter(hasAssignment))
    for (const person of task.assigneeIds) {
      const expected = personTaskDates(task, before[task.id], person).map(d => translations.get(person)?.(d) ?? d);
      if (expected.join() !== personTaskDates(afterTasks.get(task.id)!, after[task.id], person).join())
        throw new Error(
          `${task.title} · ${board.people.find(p => p.id === person)?.name}: 기존 일정의 간격을 유지할 수 없어 이동하지 않았어요.`,
        );
    }
  return next;
}
