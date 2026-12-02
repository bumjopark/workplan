import contract from '../shared/project_contract.json' with { type: 'json' };
import { limits } from './boardContract';
import { calculateSchedule, editIndependentAssignments, prepareEdit } from './scheduling';
import { personTaskDates, type Board, type BoardState } from './types';
import { monthlyMM, workload } from './workload';
import { validateLocalBoard } from './validateLocalBoard';
import type { BaselineData } from './baselines';

export type SourceRow = { title: string; role: string; start: string; end: string; values: Record<string, number> };
export type DocumentRow = SourceRow & {
  id: string;
  parentId: string | null;
  notes: string;
  personId: string | null;
  days: number | null;
  taskIds: string[];
  targetId: string;
  source: SourceRow | null;
  owner?: string;
  deliverable?: string;
  acceptance?: string;
};
export type DocumentData = {
  kind: 'wbs' | 'effort';
  title: string;
  note: string;
  months: string[];
  hoursPerMonth: number;
  rows: DocumentRow[];
  sourceRevision: number | null;
  sourceDate: string;
};
export type ProjectDocument<T = DocumentData> = {
  id: string;
  revision: number;
  status: 'draft' | 'final';
  data: T;
  updatedAt: string;
  shareUrl: string | null;
};
export type StoredDocument = ProjectDocument | ProjectDocument<BaselineData>;
export const isLegacyDocument = (record: StoredDocument): record is ProjectDocument => record.data.kind !== 'baseline';
export type DocumentSummary = Pick<ProjectDocument, 'id' | 'revision' | 'status' | 'updatedAt'> & {
  title: string;
  kind: DocumentData['kind'] | 'baseline';
};
function rowFromTasks(state: BoardState, taskIds: string[]): SourceRow | null {
  const tasks = state.data.tasks.filter(t => taskIds.includes(t.id));
  if (!tasks.length) return null;
  const dates = tasks.flatMap(t => state.schedule[t.id]?.dates ?? []).sort();
  const people = [...new Set(tasks.flatMap(t => t.assigneeIds))];
  return {
    title: tasks
      .map(t => t.title)
      .join(' / ')
      .slice(0, 160),
    role: people
      .map(id => state.data.people.find(p => p.id === id)?.name ?? '')
      .join(', ')
      .slice(0, 160),
    start: dates[0] ?? '',
    end: dates.at(-1) ?? '',
    values: {},
  };
}
// Legacy documents require complete numbers; the live view can display unknown months.
function requiredMonthlyMM(...args: Parameters<typeof monthlyMM>): Record<string, number> {
  const values = monthlyMM(...args);
  if (Object.values(values).some(value => value === null))
    throw new Error('겹치는 일정의 투입률을 인력·공수에서 정한 뒤 현재 자료와 비교해 주세요.');
  return values as Record<string, number>;
}
export function outline(rows: DocumentRow[]): { row: DocumentRow; depth: number; number: string }[] {
  const result: ReturnType<typeof outline> = [];
  const visit = (parent: string | null, prefix: string, depth: number) => {
    rows
      .filter(r => r.parentId === parent)
      .forEach((row, i) => {
        const number = `${prefix}${i + 1}`;
        result.push({ row, depth, number });
        visit(row.id, `${number}.`, depth + 1);
      });
  };
  visit(null, '', 0);
  return result;
}
export function currentSource(data: DocumentData, row: DocumentRow, state: BoardState): SourceRow | null {
  if (data.kind === 'wbs') return rowFromTasks(state, row.taskIds.length ? row.taskIds : [row.targetId]);
  if (!row.personId || !state.data.people.some(p => p.id === row.personId)) return null;
  return {
    title: state.data.people.find(p => p.id === row.personId)!.name,
    role: row.source?.role ?? '',
    start: '',
    end: '',
    values: requiredMonthlyMM(
      workload(state, { personId: row.personId, months: data.months }),
      row.personId,
      data.months,
      data.hoursPerMonth,
    ),
  };
}
export function sameSource(a: SourceRow | null, b: SourceRow | null): boolean {
  return (
    JSON.stringify(a && [a.title, a.role, a.start, a.end, Object.entries(a.values).sort()]) ===
    JSON.stringify(b && [b.title, b.role, b.start, b.end, Object.entries(b.values).sort()])
  );
}

// Sum integer thousandths once: missing estimates are not zero estimates.
export function effortTotals(data: DocumentData, month?: string) {
  const months = month ? [month] : data.months;
  let milli = 0,
    missing = 0,
    invalid = 0;
  for (const row of data.rows)
    for (const key of months) {
      if (row.values[key] === undefined) missing++;
      else if (!validMilliMM(row.values[key])) invalid++;
      else milli += row.values[key];
    }
  return { milli, missing, invalid, hours: (milli * data.hoursPerMonth) / 1000 };
}
const mmFormatter = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const formatMM = (milli: number) => mmFormatter.format(milli / 1000);

export const validMilliMM = (value: number) => Number.isInteger(value) && value >= 0 && value <= contract.maxMilliMM;

// A deterministic target ID survives draft copies and response-lost retries.
// Dates use the existing assignment functions; summary rows never become work.
export function applyWbsRows(board: Board, data: DocumentData, selected: string[], dates: boolean): Board {
  let next = structuredClone(board);
  const parents = new Set(data.rows.map(r => r.parentId));
  for (const { row } of outline(data.rows).filter(({ row }) => selected.includes(row.id) && !parents.has(row.id))) {
    if (row.taskIds.length > 1) throw new Error('여러 업무를 묶은 항목은 개별 운영 업무에서 수정해 주세요.');
    const id = row.taskIds[0] ?? row.targetId;
    let task = next.tasks.find(t => t.id === id);
    if (!task) {
      if (row.taskIds.length) throw new Error(`‘${row.title}’의 연결 업무가 삭제됐어요. 새 항목으로 작성해 주세요.`);
      let category = next.categories.find(c => c.id === 'document-import');
      if (!category) {
        category = { id: 'document-import', name: 'WBS에서 가져온 업무' };
        next.categories.push(category);
      }
      task = {
        id,
        title: row.title,
        code: '',
        type: '기타',
        categoryId: category.id,
        assigneeIds: [],
        duration: null,
        earliestStart: '',
        notes: row.notes,
      };
      const edited = { ...next, tasks: [...next.tasks, task] };
      next = prepareEdit(next, edited);
    } else {
      next = { ...next, tasks: next.tasks.map(t => (t.id === id ? { ...t, title: row.title, notes: row.notes } : t)) };
    }
    if (dates && row.start) {
      const schedule = calculateSchedule(next);
      const people = task.assigneeIds.length
        ? task.assigneeIds
        : row.personId && next.people.some(p => p.id === row.personId)
          ? [row.personId]
          : [];
      if (people.length) {
        const inputs = people.map(personId => ({
          personId,
          days: row.days ?? personTaskDates(task!, schedule[id], personId).length,
          date: row.start,
        }));
        if (inputs.every(i => i.days > 0 && i.days <= limits.duration))
          next = editIndependentAssignments(next, id, inputs);
      }
    }
  }
  validateLocalBoard(next);
  return next;
}
