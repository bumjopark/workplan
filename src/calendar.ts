import { addDays, day, iso, uid, isWeekend, type Board, type Leave } from './types';
import { independentTasks, prepareEdit } from './scheduling';

// A personal absence must not move the other people of an imported shared task.
// Split only legacy shared/partial assignments, preserving each person's actual dates first.
export function withLeaves(board: Board, leaves: Leave[]): Board {
  const blocking = (items: Leave[], person: string) =>
    items
      .filter(l => l.personId === person && l.reschedule !== false)
      .map(l => `${l.start}/${l.end}`)
      .sort()
      .join(',');
  const affected = new Set(
    board.people.filter(p => blocking(board.leaves, p.id) !== blocking(leaves, p.id)).map(p => p.id),
  );
  if (!affected.size) return { ...board, leaves };
  const ids = new Set(
    board.tasks
      .filter(
        t =>
          !t.allocations &&
          t.assigneeIds.some(id => affected.has(id)) &&
          (t.assigneeIds.length > 1 || t.participation?.some(p => p.startDay !== 1 || p.days !== t.duration)),
      )
      .map(t => t.id),
  );
  const converted = independentTasks(board, ids);
  return prepareEdit(converted, { ...converted, leaves });
}

export function timelineEnd(start: string, currentDate: string, months = 9): string {
  const base = day(start > currentDate ? start : currentDate);
  const end = iso(new Date(base.getFullYear(), base.getMonth() + months, 0, 12));
  return end > '2100-12-31' ? '2100-12-31' : end;
}

// Keep weekday positions, including common holidays, at every display scale.
export function timelineDays(start: string, currentDate: string, months = 9): string[] {
  const limit = timelineEnd(start, currentDate, months);
  const dates: string[] = [];
  for (let date = start; date <= limit; date = addDays(date, 1)) {
    if (!isWeekend(date)) dates.push(date);
  }
  return dates;
}

// Editing one day of a longer leave preserves the days on either side.
export function withVacationDay(
  board: Board,
  date: string,
  selected: string[],
  rescheduling: Record<string, boolean> = {},
): Board {
  const leaves: Leave[] = [];
  const previous = new Map(board.leaves.filter(l => l.start <= date && date <= l.end).map(l => [l.personId, l]));
  for (const leave of board.leaves) {
    const unchanged =
      selected.includes(leave.personId) &&
      (rescheduling[leave.personId] ?? leave.reschedule !== false) === (leave.reschedule !== false);
    if (date < leave.start || date > leave.end || unchanged) {
      leaves.push(leave);
      continue;
    }
    // Changing just one day must keep either side's label and scheduling choice.
    if (leave.start < date) leaves.push({ ...leave, end: addDays(date, -1) });
    if (leave.end > date) leaves.push({ ...leave, id: leave.start < date ? uid() : leave.id, start: addDays(date, 1) });
  }
  for (const personId of selected) {
    if (!leaves.some(l => l.personId === personId && l.start <= date && l.end >= date)) {
      const old = previous.get(personId);
      const reschedule = rescheduling[personId] ?? old?.reschedule !== false;
      leaves.push({
        id: uid(),
        personId,
        start: date,
        end: date,
        label: old?.label ?? '연차',
        ...(reschedule ? {} : { reschedule: false }),
      });
    }
  }
  return withLeaves(board, leaves);
}
