import {
  activePeople,
  hasAssignment,
  scheduleAbsences,
  type Board,
  type PlanPart,
  type ScheduledTask,
  type Task,
} from './types';
import { limits } from './boardContract';

const DAY = 86_400_000;
const number = (value: string) => Date.parse(`${value}T00:00:00Z`) / DAY;
const iso = (value: number) => new Date(value * DAY).toISOString().slice(0, 10);
const weekday = (value: number) => (value + 4) % 7;
const limit = number('2100-12-31');

function calendar(board: Board) {
  const holidays = new Set(board.holidays.map(h => number(h.date)));
  const ranges = new Map(board.people.map(p => [p.id, [] as [number, number][]]));
  for (const leave of scheduleAbsences(board))
    ranges.get(leave.personId)!.push([number(leave.start), number(leave.end)]);
  const away = new Map(
    [...ranges].map(([person, intervals]) => {
      const merged: [number, number][] = [];
      for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
        const previous = merged.at(-1);
        if (previous && start <= previous[1] + 1) previous[1] = Math.max(previous[1], end);
        else merged.push([start, end]);
      }
      return [person, merged];
    }),
  );
  let calendarChecks = 0,
    readinessChecks = 0;
  const next = (task: Task, from: number, workDay = 1, readiness = false) => {
    const people = activePeople(task, workDay);
    let d = from;
    while (d <= limit) {
      // The server counts actual placement checks. Readiness is extra editor
      // metadata; bound it independently so it cannot reject a valid schedule.
      if (readiness) readinessChecks += 1 + people.length;
      else calendarChecks += 1 + people.length;
      if (Math.max(calendarChecks, readinessChecks) > limits.calendarChecks)
        throw new Error('휴무·배정 구간의 계산 한도를 넘었어요. 긴 휴무 구간을 정리하거나 프로젝트를 나누어 주세요.');
      const day = weekday(d);
      if (day === 0 || day === 6) {
        d += day === 6 ? 2 : 1;
        continue;
      }
      if (holidays.has(d)) {
        d++;
        continue;
      }
      let end = d - 1;
      for (const person of people) {
        const intervals = away.get(person)!;
        let lo = 0,
          hi = intervals.length;
        while (lo < hi) {
          const middle = (lo + hi) >>> 1;
          if (intervals[middle][0] <= d) lo = middle + 1;
          else hi = middle;
        }
        if (lo > 0 && intervals[lo - 1][1] >= d) end = Math.max(end, intervals[lo - 1][1]);
      }
      if (end < d) return d;
      d = end + 1;
    }
    throw new Error('일정이 2100년을 초과합니다.');
  };
  return { next };
}

// A plan is an ordered list of work portions. A task may resume after another task.
// The server executes the same plan and remains authoritative when saving.
function execute(board: Board, withReadiness = true) {
  if (
    board.tasks
      .filter(hasAssignment)
      .reduce((sum, task) => sum + task.duration * Math.max(1, task.assigneeIds.length), 0) > limits.schedulePersonDays
  ) {
    throw new Error(
      `한 일정표의 계산량은 담당자 배정일 ${limits.schedulePersonDays.toLocaleString('en-US')}일 이내여야 합니다. 프로젝트를 나누어 주세요.`,
    );
  }
  const dates = calendar(board);
  const available = new Map(board.people.map(p => [p.id, number(board.startDate)]));
  const tasks = new Map(board.tasks.map(t => [t.id, t]));
  const taskAvailable = new Map<string, number>();
  const result: Record<string, ScheduledTask> = {};
  const parts =
    board.plan ??
    board.tasks
      .filter(hasAssignment)
      .map(t => ({ taskId: t.id, days: t.duration, ...(t.earliestStart ? { notBefore: t.earliestStart } : {}) }));
  const entries = parts.map(part => {
    const task = tasks.get(part.taskId)!;
    const previous = result[task.id];
    const offset = previous?.dates.length ?? 0;
    const from = Math.max(
      number(board.startDate),
      taskAvailable.get(task.id) ?? number(board.startDate),
      ...(board.allowOverlap ? [] : activePeople(task, offset + 1).map(p => available.get(p)!)),
    );
    const ready = withReadiness ? dates.next(task, from, offset + 1, true) : from;
    let current = Math.max(ready, part.notBefore ? number(part.notBefore) : ready);
    const assigned: string[] = [];
    const personDates = previous?.personDates ?? Object.fromEntries(task.assigneeIds.map(id => [id, [] as string[]]));
    while (assigned.length < part.days) {
      const workDay = offset + assigned.length + 1;
      const people = activePeople(task, workDay);
      if (!board.allowOverlap) current = Math.max(current, ...people.map(p => available.get(p)!));
      current = dates.next(task, current, workDay);
      const date = iso(current);
      assigned.push(date);
      people.forEach(p => {
        personDates[p].push(date);
        available.set(p, Math.max(available.get(p)!, current + 1));
      });
      current++;
    }
    taskAvailable.set(task.id, current);
    result[task.id] = {
      start: previous?.start ?? assigned[0],
      end: assigned.at(-1)!,
      dates: [...(previous?.dates ?? []), ...assigned],
      ...(task.participation?.length ? { personDates } : {}),
    };
    return { part, dates: assigned, ready: iso(ready) };
  });
  return { schedule: result, entries, available, calendar: dates };
}

export function calculateSchedule(board: Board): Record<string, ScheduledTask> {
  return execute(board, false).schedule;
}

export function ensurePlan(board: Board): Board {
  const { entries } = execute(board);
  if (board.allowOverlap)
    return { ...board, plan: entries.map(({ part, dates }) => ({ ...part, notBefore: part.notBefore ?? dates[0] })) };
  // Calendar closures can temporarily consume an intentional gap. Judge whether
  // an anchor is redundant on a calendar without closures, and retain the original
  // requested date (not the temporarily shifted date). Removing a leave/holiday
  // must restore that gap even after another task was edited in the meantime.
  const nominal =
    board.holidays.length || board.leaves.length || board.reservedTimes?.length
      ? execute({ ...board, holidays: [], leaves: [], reservedTimes: [] }).entries
      : entries;
  return {
    ...board,
    plan: entries.map(({ part }, index) => ({
      taskId: part.taskId,
      days: part.days,
      ...(part.notBefore && part.notBefore > nominal[index].ready ? { notBefore: part.notBefore } : {}),
    })),
  };
}

// Keep requested dates when switching back and forth. Fill missing dates from the
// current layout, so enabling overlaps does not collapse an existing automatic queue.
export function setOverlapMode(board: Board, allowOverlap: boolean): Board {
  if (Boolean(board.allowOverlap) === allowOverlap) return board;
  const { entries } = execute(board);
  if (!allowOverlap) entries.sort((a, b) => a.dates[0].localeCompare(b.dates[0]));
  return {
    ...board,
    allowOverlap,
    plan: entries.map(({ part, dates }) => ({
      ...part,
      notBefore: board.plan ? (part.notBefore ?? dates[0]) : dates[0],
    })),
  };
}

function mergeParts(parts: PlanPart[]): PlanPart[] {
  const result: PlanPart[] = [];
  for (const part of parts) {
    if (part.days <= 0) continue;
    const last = result.at(-1);
    if (last?.taskId === part.taskId && !part.notBefore) last.days += part.days;
    else result.push({ ...part });
  }
  return result;
}

// Keep visible dates before removing/reinserting work. Split only at actual
// gaps in partial participation, not at ordinary weekends or absences.
function anchorPlan(board: Board): Board {
  const tasks = new Map(board.tasks.map(t => [t.id, t]));
  const parts: PlanPart[] = [],
    offsets = new Map<string, number>();
  const working = calendar(board);
  for (const { part, dates } of execute(board).entries) {
    const task = tasks.get(part.taskId)!,
      offset = offsets.get(task.id) ?? 0;
    offsets.set(task.id, offset + part.days);
    for (let i = 0; i < dates.length; i++) {
      if (i === 0 || iso(working.next(task, number(dates[i - 1]) + 1, offset + i + 1)) !== dates[i]) {
        parts.push({ taskId: part.taskId, days: 1, notBefore: dates[i] });
      } else parts[parts.length - 1].days++;
    }
  }
  return { ...board, plan: mergeParts(parts) };
}

// Retain interruption points across duration, calendar, people and metadata edits.
// Extra days append to the last portion; shortening removes work from the end.
export function reconcilePlan(previous: Board, edited: Board, preserveDates = false): Board {
  const old = (preserveDates ? anchorPlan(previous) : ensurePlan(previous)).plan!;
  const tasks = new Map(edited.tasks.filter(hasAssignment).map(t => [t.id, t]));
  const remaining = new Map(edited.tasks.filter(hasAssignment).map(t => [t.id, t.duration]));
  const last = new Map(old.map((part, index) => [part.taskId, index]));
  const parts: PlanPart[] = [];
  old.forEach((part, index) => {
    if (!tasks.has(part.taskId)) return;
    const left = remaining.get(part.taskId)!;
    const days = last.get(part.taskId) === index ? left : Math.min(part.days, left);
    if (days > 0) parts.push({ ...part, days });
    remaining.set(part.taskId, left - days);
  });
  edited.tasks.forEach((task, index) => {
    if (!hasAssignment(task) || !remaining.get(task.id)) return;
    const following = new Set(edited.tasks.slice(index + 1).map(t => t.id));
    const at = parts.findIndex(part => following.has(part.taskId));
    parts.splice(at < 0 ? parts.length : at, 0, {
      taskId: task.id,
      days: task.duration,
      ...(task.earliestStart > edited.startDate ? { notBefore: task.earliestStart } : {}),
    });
  });
  return { ...edited, plan: mergeParts(parts) };
}

export function reorderTask(board: Board, taskId: string, beforeId?: string): Board {
  const normalized = ensurePlan(board);
  const task = board.tasks.find(t => t.id === taskId);
  if (!task || !hasAssignment(task)) throw new Error('담당자와 근무일 수를 먼저 지정해 주세요.');
  const parts = normalized.plan!.filter(p => p.taskId !== taskId);
  if (board.allowOverlap) {
    const scheduled = calculateSchedule({ ...normalized, plan: parts });
    const peers = board.tasks.filter(
      t =>
        t.id !== taskId && hasAssignment(t) && t.assigneeIds.some(p => task.assigneeIds.includes(p)) && scheduled[t.id],
    );
    const after = Math.max(number(board.startDate), ...peers.map(t => number(scheduled[t.id].end) + 1));
    const start =
      beforeId === '__first'
        ? board.startDate
        : beforeId && scheduled[beforeId]
          ? scheduled[beforeId].start
          : iso(after);
    const date = iso(calendar(board).next(task, number(start)));
    return { ...board, plan: [...parts, { taskId, days: task.duration, notBefore: date }] };
  }
  const at = beforeId === '__first' ? 0 : beforeId ? parts.findIndex(p => p.taskId === beforeId) : -1;
  parts.splice(at < 0 ? parts.length : at, 0, { taskId, days: task.duration });
  return { ...board, plan: mergeParts(parts) };
}

export function shiftWeekdays(date: string, offset: number) {
  let d = number(date);
  for (let left = Math.abs(offset); left > 0;) {
    d += Math.sign(offset);
    if (![0, 6].includes(weekday(d))) left--;
  }
  return iso(d);
}

export function unavailableReason(board: Board, task: Task, date: string) {
  if (date > '2100-12-31' || date < '2000-01-01') return '날짜 범위를 벗어났어요.';
  if ([0, 6].includes(weekday(number(date))) || board.holidays.some(h => h.date === date))
    return '휴일에는 일정을 놓을 수 없어요.';
  if (
    board.leaves.some(
      l => l.reschedule !== false && activePeople(task).includes(l.personId) && l.start <= date && l.end >= date,
    )
  )
    return '담당자의 휴가일에는 놓을 수 없어요.';
  if (board.reservedTimes?.some(r => activePeople(task).includes(r.personId) && r.start <= date && date <= r.end))
    return '담당자가 비워 둔 날짜에는 놓을 수 없어요.';
  return '';
}

// Expanding the usable calendar must preserve existing dates for everyone else.
// Earlier moves do not pull following work back into the old slot.
function extendStart(board: Board, date: string): Board {
  return {
    ...board,
    startDate: date,
    plan: execute(board).entries.map(({ part, dates }) => ({ ...part, notBefore: dates[0] })),
  };
}

// When work is moved later, its successor can use the vacated working days.
// Pass on the original lower bound so a task after an intentional gap never
// jumps all the way back to project start. Unselected people keep their queues.
function closeVacancy(board: Board, taskId: string): Board {
  const pendingStarts = new Map<string, string>();
  const tasks = new Map(board.tasks.map(task => [task.id, task]));
  const parts: PlanPart[] = [],
    offsets = new Map<string, number>();
  for (const { part, dates } of execute(board).entries) {
    const task = tasks.get(part.taskId)!,
      offset = offsets.get(task.id) ?? 0;
    offsets.set(task.id, offset + part.days);
    if (task.id === taskId) {
      for (const person of task.assigneeIds) {
        const first = dates.find((_, i) => activePeople(task, offset + i + 1).includes(person));
        if (first && (part.notBefore || task.participation?.some(p => p.personId === person))) {
          pendingStarts.set(person, [pendingStarts.get(person) ?? '', first].sort().at(-1)!);
        }
      }
    } else {
      for (let i = 0; i < part.days; i++) {
        const people = activePeople(task, offset + i + 1);
        const notBefore = [
          i === 0 ? (part.notBefore ?? '') : '',
          ...people.map(person => pendingStarts.get(person) ?? ''),
        ]
          .sort()
          .at(-1)!;
        parts.push({ taskId: task.id, days: 1, ...(notBefore ? { notBefore } : {}) });
        people.forEach(person => pendingStarts.delete(person));
      }
    }
  }
  return { ...board, tasks: board.tasks.filter(task => task.id !== taskId), plan: mergeParts(parts) };
}

export function createMovePlan(board: Board, taskId: string): (date: string) => Board {
  const normalized = ensurePlan(board);
  const task = board.tasks.find(t => t.id === taskId);
  if (!task || !hasAssignment(task)) throw new Error('담당자와 근무일 수를 먼저 지정해 주세요.');
  if (board.allowOverlap)
    return (date: string): Board => {
      const reason = unavailableReason(board, task, date);
      if (reason) throw new Error(reason);
      if (date < board.startDate) return createMovePlan(extendStart(board, date), taskId)(date);
      return {
        ...board,
        plan: [
          ...normalized.plan!.filter(part => part.taskId !== taskId),
          { taskId, days: task.duration, notBefore: date },
        ],
      };
    };
  // Direction matters: earlier/no-op moves keep the remaining dates; later moves
  // let following work fill the vacancy before reinserting the moved task.
  // Assignment forms can supply an unplaced task: there is no vacancy to fill.
  const originalStart = calculateSchedule(normalized)[taskId]?.start;
  const tasks = new Map(board.tasks.map(t => [t.id, t]));
  const remaining = {
    ...normalized,
    tasks: board.tasks.filter(t => t.id !== taskId),
    plan: anchorPlan(normalized).plan!.filter(p => p.taskId !== taskId),
  };
  const anchored = execute(remaining);
  let compacted: ReturnType<typeof execute> | undefined;
  return (date: string): Board => {
    const reason = unavailableReason(board, task, date);
    if (reason) throw new Error(reason);
    if (date < board.startDate) return createMovePlan(extendStart(board, date), taskId)(date);
    const without =
      originalStart && date > originalStart ? (compacted ??= execute(closeVacancy(normalized, taskId))) : anchored;
    const before: PlanPart[] = [],
      after: PlanPart[] = [];
    const joining = new Map<string, string>();
    if (task.participation?.length) {
      const target = execute({ ...normalized, plan: [{ taskId, days: task.duration, notBefore: date }] }).schedule[
        taskId
      ];
      task.assigneeIds.forEach(person => {
        const first = target.personDates?.[person]?.[0];
        if (first) joining.set(person, first);
      });
    }
    const consumed = new Map<string, number>();
    for (const { part, dates } of without.entries) {
      const item = tasks.get(part.taskId)!;
      const offset = consumed.get(item.id) ?? 0;
      consumed.set(item.id, offset + part.days);
      let count = 0;
      for (let i = 0; i < dates.length; i++) {
        const people = activePeople(item, offset + i + 1);
        const beforeJoining =
          people.some(p => joining.has(p)) && people.every(p => !joining.has(p) || dates[i] < joining.get(p)!);
        if (dates[i] < date || beforeJoining) count++;
        else break;
      }
      if (count) before.push({ ...part, days: count });
      if (count < part.days) after.push({ taskId: part.taskId, days: part.days - count, notBefore: dates[count] });
    }
    const prefix = execute({ ...normalized, plan: before });
    const ready = prefix.calendar.next(
      task,
      Math.max(number(board.startDate), ...activePeople(task).map(p => prefix.available.get(p)!)),
    );
    const placed: PlanPart = { taskId, days: task.duration, ...(iso(ready) < date ? { notBefore: date } : {}) };
    // Collision-delayed portions no longer need their earlier lower bound. Drop
    // redundant anchors so enabling overlap does not resurrect those old dates.
    const candidate = ensurePlan({ ...board, plan: mergeParts([...before, placed, ...after]) });
    if (calculateSchedule(candidate)[taskId].start !== date) throw new Error('이 위치에는 일정을 배치할 수 없어요.');
    return candidate;
  };
}

export const planEntries = (board: Board) => execute(board).entries;
