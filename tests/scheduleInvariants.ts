import assert from 'node:assert/strict';
import { calculateSchedule, ensurePlan, expandedBoard } from '../src/scheduling';
import { hasAssignment, personTaskDates, type Board, type ScheduledTask } from '../src/types';

export function assertSchedule(board: Board, actual?: Record<string, ScheduledTask>) {
  const calculated = calculateSchedule(board);
  // Passing a malformed/missing API schedule explicitly is still a mismatch.
  if (arguments.length > 1) assert.deepEqual(actual, calculated, 'server / browser schedule mismatch');
  const result = actual ?? calculated;
  const occupied = new Map(board.people.map(p => [p.id, new Set<string>()]));
  for (const task of board.tasks) {
    const scheduled = result[task.id];
    if (!hasAssignment(task)) {
      assert.equal(scheduled, undefined, `unassigned ${task.title}`);
      continue;
    }
    assert.ok(scheduled, `missing ${task.title}`);
    const union = new Set<string>();
    if (task.allocations) {
      assert.equal(task.allocations.length, task.assigneeIds.length);
      assert.equal(task.duration, Math.max(...task.allocations.map(a => a.duration)));
      assert.deepEqual(task.allocations.flatMap(a => a.assigneeIds).sort(), [...task.assigneeIds].sort());
    }
    for (const person of task.assigneeIds) {
      const dates = personTaskDates(task, scheduled, person);
      const days: number | null =
        task.allocations?.find(a => a.assigneeIds[0] === person)?.duration ??
        task.participation?.find(p => p.personId === person)?.days ??
        task.duration;
      assert.equal(dates.length, days, `${task.title} ${person}: work day count`);
      assert.deepEqual(dates, [...new Set(dates)].sort(), `${task.title} ${person}: duplicate or out-of-order days`);
      for (const date of dates) {
        assert.ok(![0, 6].includes(new Date(date + 'T12:00:00Z').getUTCDay()), `weekend ${date}`);
        assert.ok(!board.holidays.some(h => h.date === date), `holiday ${date}`);
        assert.ok(
          !board.reservedTimes?.some(r => r.personId === person && r.start <= date && date <= r.end),
          `reserved ${person} ${date}`,
        );
        assert.ok(
          !board.leaves.some(l => l.reschedule !== false && l.personId === person && l.start <= date && date <= l.end),
          `leave ${person} ${date}`,
        );
        if (!board.allowOverlap) assert.ok(!occupied.get(person)!.has(date), `overlap ${person} ${date}`);
        occupied.get(person)!.add(date);
        union.add(date);
      }
    }
    if (task.allocations || !task.participation?.length) assert.deepEqual(scheduled.dates, [...union].sort());
    assert.equal(scheduled.start, scheduled.dates[0]);
    assert.equal(scheduled.end, scheduled.dates.at(-1));
  }
  const expanded = expandedBoard(ensurePlan(board));
  const totals = new Map(expanded.tasks.map(t => [t.id, 0]));
  for (const part of expanded.plan!) {
    assert.ok(totals.has(part.taskId));
    assert.ok(part.days >= 1 && Number.isInteger(part.days));
    totals.set(part.taskId, totals.get(part.taskId)! + part.days);
  }
  for (const task of expanded.tasks) assert.equal(totals.get(task.id), hasAssignment(task) ? task.duration : 0);
}

export function personCalendar(board: Board, result: Record<string, ScheduledTask>, person: string) {
  return Object.fromEntries(
    board.tasks.filter(t => t.assigneeIds.includes(person)).map(t => [t.id, personTaskDates(t, result[t.id], person)]),
  );
}
export function assertOthersUnchanged(before: Board, after: Board, people: string[]) {
  const a = calculateSchedule(before),
    b = calculateSchedule(after);
  for (const p of before.people)
    if (!people.includes(p.id))
      assert.deepEqual(
        personCalendar(after, b, p.id),
        personCalendar(before, a, p.id),
        `unselected person changed: ${p.id}`,
      );
}

// Broad preservation bounds for generated sequences, not an exact oracle for
// successor placement. move-gap.spec.ts supplies explicit dates for vacancy
// filling. Earlier moves must not compact peers; unselected people stay put.
export function assertMovePreservesOthers(before: Board, after: Board, taskId: string, people: string[]) {
  const initial = calculateSchedule(before),
    final = calculateSchedule(after);
  assertOthersUnchanged(before, after, people);
  const moved = after.tasks.find(t => t.id === taskId)!;
  for (const person of people) {
    const target = new Set(personTaskDates(moved, final[taskId], person));
    const originalStart = personTaskDates(
      before.tasks.find(t => t.id === taskId)!,
      initial[taskId],
      person,
    )[0];
    const forward = originalStart && [...target][0] > originalStart && !before.allowOverlap;
    const peers = before.tasks.filter(t => t.id !== taskId && t.assigneeIds.includes(person));
    const collision = peers.some(t => personTaskDates(t, initial[t.id], person).some(date => target.has(date)));
    for (const task of peers) {
      const oldDates = personTaskDates(task, initial[task.id], person);
      const nextDates = personTaskDates(
        after.tasks.find(t => t.id === task.id)!,
        final[task.id],
        person,
      );
      assert.equal(nextDates.length, oldDates.length);
      if (forward) {
        nextDates.forEach((date, i) => {
          if (oldDates[i] < originalStart)
            assert.equal(date, oldDates[i], `work before the vacancy changed: ${task.id}/${person}`);
          else assert.ok(date >= originalStart, `work moved before the vacancy: ${task.id}/${person}`);
        });
      } else {
        nextDates.forEach((date, i) =>
          assert.ok(date >= oldDates[i], `move pulled ${task.id}/${person}: ${oldDates[i]} -> ${date}`),
        );
        if (!collision || before.allowOverlap)
          assert.deepEqual(nextDates, oldDates, `non-colliding move changed ${task.id}/${person}`);
      }
    }
  }
}
