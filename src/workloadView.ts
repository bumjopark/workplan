import contract from '../shared/project_contract.json' with { type: 'json' };
import { addDays, isWeekend, type BoardState } from './types';
import { taskTree } from './taskHierarchy';
import { workload, type LoadEntry } from './workload';

export type WorkloadUnit = 'daily' | 'monthly';
export type WorkloadPeriod = 'fortnight' | 'month' | 'quarter' | 'project';
export type WorkloadCell = { known: number; unknown: number };
export type WorkloadRow = {
  id: string;
  name: string;
  number?: string;
  depth?: number;
  parentId?: string | null;
  summary?: boolean;
  cells: WorkloadCell[];
};
export const monthOffset = (month: string, offset: number) => {
  const date = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
};
const monthEnd = (month: string) => addDays(monthOffset(month, 1) + '-01', -1);
export function projectMonths(state: Pick<BoardState, 'data' | 'schedule'>) {
  // Milestones and summary spans are not assignments.
  const dates = state.data.tasks
    .filter(t => !t.milestone && t.assigneeIds.length)
    .flatMap(t => {
      const s = state.schedule[t.id];
      return s ? [s.start, s.end] : [];
    })
    .filter(Boolean)
    .sort();
  return {
    first: (dates[0] ?? state.data.startDate).slice(0, 7),
    last: (dates.at(-1) ?? state.data.startDate).slice(0, 7),
  };
}
export function workloadRange(
  state: Pick<BoardState, 'data' | 'schedule'>,
  unit: WorkloadUnit,
  period: WorkloadPeriod,
  anchor: string,
  page = 0,
) {
  let from = anchor,
    to = anchor;
  if (unit === 'monthly' && period === 'project') {
    const { first, last } = projectMonths(state);
    const monthsBetween =
      (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(last.slice(5)) - Number(first.slice(5));
    const lastPage = Math.floor(monthsBetween / contract.months);
    const currentPage = Math.max(0, Math.min(page, lastPage));
    from = monthOffset(first, currentPage * contract.months) + '-01';
    to = monthEnd([monthOffset(from, contract.months - 1), last].sort()[0]);
    return { from, to, page: currentPage, lastPage };
  }
  if (period === 'fortnight' && unit === 'daily') to = addDays(from, 13);
  else if (period === 'quarter') {
    const month = Number(anchor.slice(5, 7));
    from = `${anchor.slice(0, 4)}-${String(Math.floor((month - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
    to = monthEnd(monthOffset(from, 2));
  } else {
    from = anchor.slice(0, 7) + '-01';
    to = monthEnd(from.slice(0, 7));
  }
  return { from, to: to > '2100-12-31' ? '2100-12-31' : to, page: 0, lastPage: 0 };
}
export function workloadColumns(unit: WorkloadUnit, from: string, to: string) {
  const columns: string[] = [];
  if (unit === 'monthly') {
    for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = monthOffset(m, 1)) columns.push(m);
  } else {
    for (let d = from; d <= to; d = addDays(d, 1)) if (!isWeekend(d)) columns.push(d);
  }
  return columns;
}
export const sumWorkload = (cells: WorkloadCell[]): WorkloadCell =>
  cells.reduce((sum, cell) => ({ known: sum.known + cell.known, unknown: sum.unknown + cell.unknown }), {
    known: 0,
    unknown: 0,
  });
export const formatWorkload = (value: number, unit: WorkloadUnit) =>
  unit === 'monthly' ? (value / 1000).toFixed(3) : (value / 60).toLocaleString('ko-KR', { maximumFractionDigits: 2 });

export function workloadTables(
  state: Pick<BoardState, 'data' | 'schedule'>,
  unit: WorkloadUnit,
  from: string,
  to: string,
  personId = '',
  supplied?: LoadEntry[],
) {
  const columns = workloadColumns(unit, from, to);
  const entries = supplied ?? workload(state, { from, to, personId: personId || undefined });
  const hours = state.data.hoursPerMonth ?? contract.defaultMonthlyHours;
  // Group once: large project windows must not scan every assignment for every cell.
  const personGroups = new Map<string, Map<string, LoadEntry[]>>(),
    taskGroups = new Map<string, Map<string, LoadEntry[]>>();
  for (const entry of entries) {
    const key = unit === 'monthly' ? entry.date.slice(0, 7) : entry.date;
    for (const [groups, id] of [
      [personGroups, entry.personId],
      [taskGroups, entry.taskId],
    ] as const) {
      const row = groups.get(id) ?? new Map<string, LoadEntry[]>();
      const cell = row.get(key) ?? [];
      cell.push(entry);
      row.set(key, cell);
      groups.set(id, row);
    }
  }
  const cellsFor = (groups: Map<string, Map<string, LoadEntry[]>>, id: string) =>
    columns.map(column => {
      const cell = groups.get(id)?.get(column) ?? [];
      const unknown = cell.some(e => e.minutes === null) ? 1 : 0;
      const minutes = cell.reduce((sum, e) => sum + (e.minutes ?? 0), 0);
      return {
        known: unit === 'monthly' ? Math.round((minutes / (hours * 60)) * 1000) : minutes,
        unknown,
      };
    });
  const people: WorkloadRow[] = state.data.people
    .filter(p => !personId || p.id === personId)
    .map(p => ({ id: p.id, name: p.name, cells: cellsFor(personGroups, p.id) }));
  const tree = taskTree(state.data);
  const tasks: WorkloadRow[] = tree.map(row => ({
    id: row.task.id,
    name: row.task.title,
    number: row.number,
    depth: row.depth,
    parentId: row.task.parentId,
    summary: row.summary,
    cells:
      row.summary || row.task.milestone
        ? columns.map(() => ({ known: 0, unknown: 0 }))
        : cellsFor(taskGroups, row.task.id),
  }));
  const byId = new Map(tasks.map(row => [row.id, row]));
  for (const row of [...tasks].reverse()) {
    const parent = row.parentId && byId.get(row.parentId);
    if (parent) parent.cells = parent.cells.map((cell, i) => sumWorkload([cell, row.cells[i]]));
  }
  return { columns, people, tasks };
}
