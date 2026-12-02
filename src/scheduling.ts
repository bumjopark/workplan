import { limits } from './boardContract';
import * as core from './coreScheduling';
import {
  addDays,
  hasAssignment,
  normalizeParticipation,
  participationFor,
  personTaskDates,
  scheduleAbsences,
  uid,
  withoutAssignment,
  isWeekend,
  type Allocation,
  type Board,
  type ScheduledTask,
  type Task,
} from './types';
export { shiftWeekdays, unavailableReason } from './coreScheduling';

export function expandedBoard(board: Board): Board {
  return {
    ...board,
    tasks: board.tasks.flatMap(t =>
      t.allocations ? t.allocations.map(a => ({ ...t, ...a, allocations: undefined, participation: undefined })) : [t],
    ),
  };
}
const restore = (board: Board, planned: Board): Board => ({
  ...board,
  startDate: planned.startDate,
  plan: planned.plan,
});
export function calculateSchedule(board: Board): Record<string, ScheduledTask> {
  const raw = core.calculateSchedule(expandedBoard(board));
  const result: Record<string, ScheduledTask> = {};
  for (const task of board.tasks) {
    if (!task.allocations) {
      if (raw[task.id]) result[task.id] = raw[task.id];
      continue;
    }
    const personDates = Object.fromEntries(
      task.assigneeIds.map(id => [
        id,
        task
          .allocations!.filter(a => a.assigneeIds.includes(id))
          .flatMap(a => raw[a.id]?.dates ?? [])
          .sort(),
      ]),
    );
    const dates = [...new Set(Object.values(personDates).flat())].sort();
    if (dates.length) result[task.id] = { start: dates[0], end: dates.at(-1)!, dates, personDates };
  }
  return result;
}
export const ensurePlan = (board: Board): Board => restore(board, core.ensurePlan(expandedBoard(board)));
export const setOverlapMode = (board: Board, allowOverlap: boolean): Board => ({
  ...restore(board, core.setOverlapMode(expandedBoard(board), allowOverlap)),
  allowOverlap,
});
export function reconcilePlan(previous: Board, edited: Board, preserveDates = false): Board {
  // Form edits and deletions must obey the same scope as direct manipulation.
  // Compare workload, not metadata or presentation order, before detaching neighbours.
  const old = new Map(previous.tasks.map(t => [t.id, t]));
  const next = new Map(edited.tasks.map(t => [t.id, t]));
  const workload = (t?: Task) => t && JSON.stringify([t.assigneeIds, t.duration, t.participation, t.allocations]);
  const affected = new Set<string>();
  for (const id of new Set([...old.keys(), ...next.keys()])) {
    if (workload(old.get(id)) === workload(next.get(id))) continue;
    for (const person of [...(old.get(id)?.assigneeIds ?? []), ...(next.get(id)?.assigneeIds ?? [])])
      affected.add(person);
  }
  const base = independentQueue(previous, [...affected]);
  const converted = new Map(base.tasks.filter(t => t.allocations && !old.get(t.id)?.allocations).map(t => [t.id, t]));
  const data = {
    ...edited,
    tasks: edited.tasks.map(t => {
      const before = converted.get(t.id);
      return before && !t.allocations
        ? normalizeParticipation({ ...t, allocations: before.allocations, participation: undefined })
        : t;
    }),
  };
  // Resizing may push collisions later, but never pull neighbours into newly
  // freed time. Calendar edits and removing an assignment retain their rules.
  const resized = previous.tasks.some(task => {
    const after = next.get(task.id);
    return (
      after &&
      task.assigneeIds.some(
        id => after.assigneeIds.includes(id) && participationFor(task, id).days !== participationFor(after, id).days,
      )
    );
  });
  return restore(data, core.reconcilePlan(expandedBoard(base), expandedBoard(data), preserveDates || resized));
}
export const prepareEdit = (previous: Board, edited: Board): Board => {
  const normalized = { ...edited, tasks: edited.tasks.map(normalizeParticipation) };
  if (
    Boolean(previous.allowOverlap) !== Boolean(normalized.allowOverlap) ||
    (normalized.plan && JSON.stringify(normalized.plan) !== JSON.stringify(previous.plan))
  )
    return normalized;
  return reconcilePlan(previous, normalized);
};
export const scopeSchedule = (task: Task, scheduled: ScheduledTask, personIds: string[]): ScheduledTask => {
  const dates = [...new Set(personIds.flatMap(id => personTaskDates(task, scheduled, id)))].sort();
  return { start: dates[0] ?? scheduled.start, end: dates.at(-1) ?? scheduled.end, dates };
};
export const scopeTask = (task: Task, personIds: string[]): Task => ({
  ...task,
  allocations: undefined,
  participation: undefined,
  assigneeIds: personIds,
  duration: Math.max(1, ...personIds.map(id => participationFor(task, id).days)),
});
const samePeople = (a: string[], b: string[]) => a.length === b.length && a.every(id => b.includes(id));

// Plan IDs refer to individual allocations; the parent task keeps its metadata.
// Every existing person's date is preserved during conversion, including
// split portions and intentional gaps. Allocation IDs reuse the existing plan engine.
export function independentTasks(board: Board, taskIds: Set<string>): Board {
  const needed = board.tasks.filter(t => taskIds.has(t.id) && hasAssignment(t) && !t.allocations);
  if (!needed.length) return board;
  const scheduled = calculateSchedule(board);
  const replacements = new Map(
    needed.map(task => {
      const allocations: Allocation[] = task.assigneeIds.map(person => {
        const dates = personTaskDates(task, scheduled[task.id], person);
        return { id: `alloc-${uid()}`, assigneeIds: [person], duration: dates.length, earliestStart: dates[0] };
      });
      return [
        task.id,
        { ...task, allocations, participation: undefined, duration: Math.max(...allocations.map(a => a.duration)) },
      ];
    }),
  );
  const holidays = new Set(board.holidays.map(h => h.date));
  const blocked = new Map(board.people.map(p => [p.id, new Set<string>()]));
  for (const r of scheduleAbsences(board))
    for (let d = r.start; d <= r.end; d = addDays(d, 1)) blocked.get(r.personId)!.add(d);
  const nextDate = (date: string, person: string) => {
    let next = addDays(date, 1);
    while (next <= '2100-12-31' && (isWeekend(next) || holidays.has(next) || blocked.get(person)!.has(next)))
      next = addDays(next, 1);
    return next;
  };
  const automatic = new Set<NonNullable<Board['plan']>[number]>();
  const plan = core.planEntries(expandedBoard(board)).flatMap(({ part, dates }) => {
    const task = replacements.get(part.taskId);
    if (!task) return [part];
    // Preserve actual gaps, but one uninterrupted person-run needs only one part.
    return task.allocations.flatMap(a => {
      const person = a.assigneeIds[0],
        included = new Set(personTaskDates(task, scheduled[task.id], person));
      const runs: NonNullable<Board['plan']> = [];
      let previous = '';
      for (const date of dates.filter(d => included.has(d))) {
        if (previous && nextDate(previous, person) === date) runs.at(-1)!.days++;
        else {
          const run = { taskId: a.id, days: 1, notBefore: date };
          runs.push(run);
          if (!part.notBefore) automatic.add(run);
        }
        previous = date;
      }
      return runs;
    });
  });
  const converted = { ...board, tasks: board.tasks.map(t => replacements.get(t.id) ?? t), plan };
  // Splitting a joint task must not turn a calendar delay into an intentional
  // start constraint. Remove only newly generated, currently redundant anchors;
  // keep source constraints and any anchor needed to preserve a person's dates.
  const entries = core.planEntries(expandedBoard(converted));
  return {
    ...converted,
    plan: entries.map(({ part, ready }) =>
      automatic.has(part) && part.notBefore! <= ready ? { taskId: part.taskId, days: part.days } : part,
    ),
  };
}
export function independentTask(board: Board, taskId: string): Board {
  const task = board.tasks.find(t => t.id === taskId);
  if (!task || !hasAssignment(task)) throw new Error('담당자와 근무일 수를 먼저 지정해 주세요.');
  return independentTasks(board, new Set([taskId]));
}

function selectedAllocation(board: Board, taskId: string, personIds?: string[]) {
  const task = board.tasks.find(t => t.id === taskId)!;
  const hasPartialDays = task.participation?.some(p => p.startDay !== 1 || p.days !== task.duration);
  if (!task.allocations && (!personIds || (!hasPartialDays && samePeople(personIds, task.assigneeIds))))
    return { board, id: taskId };
  const people =
    personIds ??
    (task.allocations
      ? task.allocations.reduce((a, b) => (a.duration >= b.duration ? a : b)).assigneeIds
      : task.assigneeIds);
  const converted = independentTask(board, taskId);
  return {
    board: converted,
    id: converted.tasks.find(t => t.id === taskId)!.allocations!.find(a => samePeople(a.assigneeIds, people))!.id,
  };
}

// Moving a person's work can displace both earlier and later work in their queue.
// Detach joint neighbours from people outside that scope before changing the plan;
// converting only the grabbed task still lets a neighbour move its other people.
export function independentQueue(board: Board, people: string[]): Board {
  const selected = new Set(people);
  return independentTasks(
    board,
    new Set(
      board.tasks
        .filter(
          t =>
            !t.allocations && t.assigneeIds.some(id => selected.has(id)) && t.assigneeIds.some(id => !selected.has(id)),
        )
        .map(t => t.id),
    ),
  );
}

export function createMovePlan(board: Board, taskId: string, personIds?: string[]): (date: string) => Board {
  const selected = selectedAllocation(board, taskId, personIds);
  const people = expandedBoard(selected.board).tasks.find(t => t.id === selected.id)!.assigneeIds;
  const isolated = independentQueue(selected.board, people);
  const move = core.createMovePlan(expandedBoard(isolated), selected.id);
  return date => restore(isolated, move(date));
}
export function reorderTask(board: Board, taskId: string, beforeId?: string): Board {
  const selected = selectedAllocation(board, taskId);
  const people = expandedBoard(selected.board).tasks.find(t => t.id === selected.id)!.assigneeIds;
  const isolated = independentQueue(selected.board, people);
  const beforeTask = isolated.tasks.find(t => t.id === beforeId);
  const before =
    beforeTask?.allocations?.find(a => a.assigneeIds.some(id => people.includes(id)))?.id ??
    beforeTask?.allocations?.[0]?.id ??
    beforeId;
  return restore(isolated, core.reorderTask(expandedBoard(isolated), selected.id, before));
}
export function resizeScope(board: Board, taskId: string, personIds: string[], offset: number): Board {
  const selected = selectedAllocation(independentQueue(board, personIds), taskId, personIds);
  const task = selected.board.tasks.find(t => t.id === taskId)!;
  const edited = task.allocations
    ? normalizeParticipation({
        ...task,
        allocations: task.allocations.map(a =>
          a.id === selected.id ? { ...a, duration: Math.min(limits.duration, Math.max(1, a.duration + offset)) } : a,
        ),
      })
    : normalizeParticipation({ ...task, duration: Math.min(limits.duration, Math.max(1, task.duration! + offset)) });
  return reconcilePlan(selected.board, {
    ...selected.board,
    tasks: selected.board.tasks.map(t => (t.id === taskId ? edited : t)),
  });
}
export function unassignScope(board: Board, taskId: string, personIds: string[]): Board {
  board = independentQueue(board, personIds);
  const task = board.tasks.find(t => t.id === taskId)!;
  if (!samePeople(task.assigneeIds, personIds)) board = independentTask(board, taskId);
  const tasks = board.tasks.map(t => {
    if (t.id !== taskId) return t;
    const assigneeIds = t.assigneeIds.filter(id => !personIds.includes(id));
    return assigneeIds.length ? normalizeParticipation({ ...t, assigneeIds }) : withoutAssignment(t);
  });
  return reconcilePlan(board, { ...board, tasks });
}

type AssignmentInput = { personId: string; days: number; date: string };
export function editIndependentAssignments(
  board: Board,
  taskId: string,
  inputs: AssignmentInput[],
  replacePeople: string[] = [],
): Board {
  const original = board.tasks.find(t => t.id === taskId)!;
  const previous = calculateSchedule(board)[taskId];
  const affected = new Set([
    ...replacePeople,
    ...original.assigneeIds.filter(id => !inputs.some(i => i.personId === id)),
  ]);
  for (const input of inputs)
    if (
      !original.assigneeIds.includes(input.personId) ||
      participationFor(original, input.personId).days !== input.days ||
      personTaskDates(original, previous, input.personId)[0] !== input.date
    )
      affected.add(input.personId);
  board = independentQueue(board, [...affected]);
  const task = board.tasks.find(t => t.id === taskId)!;
  const allocations: Allocation[] = inputs.map(item => ({
    id: task.allocations?.find(a => samePeople(a.assigneeIds, [item.personId]))?.id ?? `alloc-${uid()}`,
    assigneeIds: [item.personId],
    duration: item.days,
    earliestStart: item.date,
  }));
  const edited = {
    ...board,
    tasks: board.tasks.map(t =>
      t.id === taskId
        ? {
            ...t,
            assigneeIds: inputs.map(i => i.personId),
            duration: Math.max(...allocations.map(a => a.duration)),
            allocations,
            participation: undefined,
          }
        : t,
    ),
  };
  // A dated reassignment removes the old portion before inserting its new one.
  // Preserve neighbours before that removal, including simultaneous resizing.
  const relocating = allocations.filter(
    allocation =>
      !task.allocations?.some(a => a.id === allocation.id) ||
      previous?.personDates?.[allocation.assigneeIds[0]]?.[0] !== allocation.earliestStart ||
      replacePeople.includes(allocation.assigneeIds[0]),
  );
  let next = reconcilePlan(board, edited, relocating.length > 0);
  for (const allocation of relocating) {
    next = restore(
      next,
      core.createMovePlan(
        { ...expandedBoard(next), plan: next.plan!.filter(p => p.taskId !== allocation.id) },
        allocation.id,
      )(allocation.earliestStart),
    );
  }
  return next;
}
