import type { Board, Person, ReservedTime, ScheduledTask } from './types';

// Binary bounds also handle weekends and ranges outside the visible month.
export function daySpan(days: string[], start: string, end: string, includeEnd = true) {
  const bound = (date: string, after: boolean) => {
    let low = 0,
      high = days.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (days[mid] < date || (after && days[mid] === date)) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const first = bound(start, false),
    last = bound(end, includeEnd);
  return { first, count: Math.max(0, last - first) };
}

export function absenceProjection(days: string[], board: Pick<Board, 'people' | 'leaves' | 'reservedTimes'>) {
  const people = new Map(board.people.map((p, index) => [p.id, { person: p, index }]));
  const vacations = days.map(() => new Set<string>()),
    reservations = days.map(() => new Set<string>());
  const blockingVacations = days.map(() => new Set<string>());
  const spans = new Map<string, { item: ReservedTime; first: number; count: number }[]>();
  for (const [items, dates] of [
    [board.leaves, vacations],
    [board.reservedTimes ?? [], reservations],
  ] as const) {
    for (const item of items) {
      if (!people.has(item.personId)) continue;
      const span = daySpan(days, item.start, item.end);
      for (let i = span.first; i < span.first + span.count; i++) {
        dates[i].add(item.personId);
        if (items === board.leaves && (!('reschedule' in item) || item.reschedule !== false))
          blockingVacations[i].add(item.personId);
      }
      if (items === board.reservedTimes && span.count) {
        const list = spans.get(item.personId) ?? [];
        list.push({ item, ...span });
        spans.set(item.personId, list);
      }
    }
  }
  const names = (sets: Set<string>[]): Person[][] =>
    sets.map(ids =>
      [...ids].sort((a, b) => people.get(a)!.index - people.get(b)!.index).map(id => people.get(id)!.person),
    );
  return { vacations: names(vacations), reservations: names(reservations), blockingVacations, spans };
}

export function sameSchedule(a: ScheduledTask | undefined, b: ScheduledTask | undefined) {
  if (a === b) return true;
  if (!a || !b || a.start !== b.start || a.end !== b.end) return false;
  const equal = (x: string[], y: string[]) => x.length === y.length && x.every((date, i) => date === y[i]);
  if (!equal(a.dates, b.dates)) return false;
  // A legacy joint assignment uses `dates` for every participant. Converting it
  // to independent assignments adds personDates without necessarily moving work.
  const people = new Set([...Object.keys(a.personDates ?? {}), ...Object.keys(b.personDates ?? {})]);
  return [...people].every(id =>
    equal(a.personDates ? (a.personDates[id] ?? []) : a.dates, b.personDates ? (b.personDates[id] ?? []) : b.dates),
  );
}

// Tasks whose dates differ between two calculations of the same board.
export const changedTaskIds = (
  board: Board,
  before: Record<string, ScheduledTask>,
  after: Record<string, ScheduledTask>,
) => new Set(board.tasks.filter(t => !sameSchedule(before[t.id], after[t.id])).map(t => t.id));
