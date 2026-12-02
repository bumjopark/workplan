import { personTaskDates, type ReservedTime, type ScheduledTask, type Task } from './types';
type TaskBarSegment = { start: number; length: number; personIds: string[]; lane: number; workdays?: number };

// Use this person's full schedule, before clipping to the visible month or sheet.
// A reservation belongs in a task lane only when that same task resumes after it.
export function reservationInterruptsWork(work: readonly string[], reserved: Pick<ReservedTime, 'start' | 'end'>) {
  return work.length > 1 && work[0] < reserved.start && work[work.length - 1] > reserved.end;
}

// Each person has a stable lane, even when several people share the same dates.
export function taskBars(
  task: Task,
  scheduled: ScheduledTask | undefined,
  dayIndexes: Map<string, number>,
  personId?: string,
  coarse = false,
) {
  const segments: TaskBarSegment[] = [];
  const people = personId ? [personId] : task.assigneeIds;
  if (!scheduled) return { segments, lanes: 0 };
  people.forEach((id, lane) => {
    if (coarse) {
      const dates = personTaskDates(task, scheduled, id);
      const visible = [...dayIndexes.keys()];
      if (dates.length && visible.length && dates[0] <= visible.at(-1)! && dates.at(-1)! >= visible[0]) {
        const start = dayIndexes.get(dates[0]) ?? 0;
        const end = dayIndexes.get(dates.at(-1)!) ?? visible.length - 1;
        segments.push({
          start,
          length: end - start + 1,
          personIds: [id],
          lane,
          workdays: dates.filter(date => dayIndexes.has(date)).length,
        });
      }
      return;
    }
    let last: TaskBarSegment | undefined;
    for (const date of personTaskDates(task, scheduled, id)) {
      const start = dayIndexes.get(date);
      if (start === undefined) continue;
      if (last && last.start + last.length === start) last.length++;
      else {
        last = { start, length: 1, personIds: [id], lane };
        segments.push(last);
      }
    }
  });
  return { segments, lanes: Math.max(0, people.length - 1) };
}
