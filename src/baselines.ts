import contract from '../shared/project_contract.json' with { type: 'json' };
import { addDays, isWeekend, personTaskDates, uid, type BoardState } from './types';
import { taskRollups, taskTree, type TaskStatus } from './taskHierarchy';
import type { ProjectDocument, StoredDocument } from './projectDocuments';

export type BaselineMonth = { minutes: number; unknown: boolean };
export type BaselineMonths = Record<string, BaselineMonth>;
export type BaselineTask = {
  number: string;
  parentNumber: string;
  title: string;
  category: string;
  milestone: boolean;
  summary: boolean;
  status: TaskStatus;
  progress: number;
  start: string;
  end: string;
  days: number;
  role: string;
  owner: string;
  deliverable: string;
  acceptance: string;
  monthly: BaselineMonths;
};
// Private board references live only in fields stripped by the 2b public payload.
// The links row aligns taskIds with tasks; all other snapshot fields are public-safe.
export type BaselineRow = {
  id: string;
  parentId: null;
  title: string;
  role: string;
  start: string;
  end: string;
  values: Record<string, number>;
  rowKind: 'links' | 'person';
  taskIds: string[];
  personId: string | null;
  monthly: BaselineMonths;
};
export type BaselineData = {
  kind: 'baseline';
  title: string;
  note: string;
  months: string[];
  hoursPerMonth: number;
  rows: BaselineRow[];
  tasks: BaselineTask[];
  sourceRevision: number | null;
  sourceDate: string;
  capturedAt: string;
};
export type BaselineDocument = ProjectDocument<BaselineData>;
export const isBaseline = (record: StoredDocument): record is BaselineDocument => record.data.kind === 'baseline';
const emptyMonth = (): BaselineMonth => ({ minutes: 0, unknown: false });
export const baselineMonth = (months: BaselineMonths, month: string): BaselineMonth => months[month] ?? emptyMonth();
export const milliMM = (minutes: number, hours: number) => Math.round((minutes / (hours * 60)) * 1000);
export const formatMilliMM = (value: number, signed = false) =>
  `${signed && value > 0 ? '+' : value < 0 ? '−' : ''}${(Math.abs(value) / 1000).toFixed(3)}`;
export const formatMM = (minutes: number, hours: number, signed = false) =>
  formatMilliMM(milliMM(minutes, hours), signed);
// The shown difference is the difference of the two shown values, so the three columns always agree.
export const differenceMM = (before: BaselineMonth, after: BaselineMonth, hours: number) =>
  milliMM(after.minutes, hours) - milliMM(before.minutes, hours);
const addMonth = (target: BaselineMonths, month: string, minutes: number | null) => {
  const old = baselineMonth(target, month);
  target[month] = {
    minutes: (Math.round(old.minutes * 100) + Math.round((minutes ?? 0) * 100)) / 100,
    unknown: old.unknown || minutes === null,
  };
};

export function baselineTitle(title: string): string {
  if (!title.trim() || Array.from(title).length > 160) throw new Error('기준선 이름을 1~160자로 입력해 주세요.');
  return title.trim();
}

export function captureBaseline(
  state: Pick<BoardState, 'data' | 'schedule' | 'revision'>,
  title: string,
  capturedAt = new Date().toISOString(),
): BaselineData {
  const name = baselineTitle(title);
  const board = state.data,
    people = new Map(board.people.map(p => [p.id, p]));
  // Streaming two passes retains the full project without the live view's window limit.
  const counts = new Map<string, number>();
  for (const task of board.tasks)
    for (const personId of task.assigneeIds)
      for (const date of personTaskDates(task, state.schedule[task.id], personId))
        if (!isWeekend(date)) {
          const key = `${personId}:${date}`;
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
  const byTask = new Map<string, BaselineMonths>(),
    byPerson = new Map<string, BaselineMonths>();
  const monthSet = new Set<string>();
  for (const task of board.tasks)
    for (const personId of task.assigneeIds)
      for (const date of personTaskDates(task, state.schedule[task.id], personId))
        if (!isWeekend(date)) {
          const month = date.slice(0, 7),
            percent = task.load?.[personId] ?? ((counts.get(`${personId}:${date}`) ?? 0) > 1 ? null : 100);
          const minutes =
            percent === null
              ? null
              : ((people.get(personId)?.dailyMinutes ?? contract.defaultDailyMinutes) * percent) / 100;
          const taskMonths = byTask.get(task.id) ?? {},
            personMonths = byPerson.get(personId) ?? {};
          addMonth(taskMonths, month, minutes);
          addMonth(personMonths, month, minutes);
          byTask.set(task.id, taskMonths);
          byPerson.set(personId, personMonths);
          monthSet.add(month);
        }
  const tree = taskTree(board),
    rollups = taskRollups(board, state.schedule);
  const numbers = new Map(tree.map(row => [row.task.id, row.number]));
  for (const row of [...tree].reverse())
    if (row.task.parentId) {
      const parent = byTask.get(row.task.parentId) ?? {};
      for (const [month, value] of Object.entries(byTask.get(row.task.id) ?? {})) {
        addMonth(parent, month, value.minutes);
        if (value.unknown) parent[month].unknown = true;
      }
      byTask.set(row.task.parentId, parent);
    }
  const tasks: BaselineTask[] = tree.map(({ task, number, summary }) => {
    const s = state.schedule[task.id],
      rolled = rollups.get(task.id);
    return {
      number,
      parentNumber: task.parentId ? numbers.get(task.parentId)! : '',
      title: task.title,
      category: board.categories.find(c => c.id === task.categoryId)?.name ?? '',
      milestone: Boolean(task.milestone),
      summary,
      status: summary ? rolled!.status : (task.status ?? 'todo'),
      progress: summary ? rolled!.progress : (task.progress ?? 0),
      start: task.milestone ? task.earliestStart : summary ? (rolled?.start ?? '') : (s?.start ?? ''),
      end: task.milestone ? task.earliestStart : summary ? (rolled?.end ?? '') : (s?.end ?? ''),
      days: summary ? (rolled?.dates.length ?? 0) : (task.duration ?? 0),
      role: task.assigneeIds.map(id => people.get(id)?.name ?? '').join(', '),
      owner: task.owner ?? '',
      deliverable: task.deliverable ?? '',
      acceptance: task.acceptance ?? '',
      monthly: byTask.get(task.id) ?? {},
    };
  });
  const months = monthSet.size ? [...monthSet].sort() : [board.startDate.slice(0, 7)];
  const rows: BaselineRow[] = [
    {
      id: uid(),
      parentId: null,
      title: '기준선 WBS',
      role: '',
      start: '',
      end: '',
      values: {},
      rowKind: 'links',
      taskIds: tree.map(r => r.task.id),
      personId: null,
      monthly: {},
    },
  ];
  for (const person of board.people) {
    const monthly = byPerson.get(person.id) ?? {},
      values: Record<string, number> = {};
    for (const month of months) {
      const value = baselineMonth(monthly, month);
      if (!value.unknown) values[month] = milliMM(value.minutes, board.hoursPerMonth ?? contract.defaultMonthlyHours);
    }
    rows.push({
      id: uid(),
      parentId: null,
      title: person.name,
      role: '담당자',
      start: '',
      end: '',
      values,
      rowKind: 'person',
      taskIds: [],
      personId: person.id,
      monthly,
    });
  }
  rows[0].values = Object.fromEntries(months.map(month => [month, 0]));
  return {
    kind: 'baseline',
    title: name,
    note: '',
    months,
    hoursPerMonth: board.hoursPerMonth ?? contract.defaultMonthlyHours,
    rows,
    tasks,
    sourceRevision: state.revision,
    sourceDate: capturedAt.slice(0, 10),
    capturedAt,
  };
}

// Match PostgreSQL jsonb::text spacing for the shared demo byte budget.
export const documentBytes = (value: unknown): number => {
  const json = JSON.stringify(value);
  let spaced = '',
    quoted = false,
    escaped = false;
  for (const c of json) {
    spaced += c;
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ':' || c === ',') spaced += ' ';
  }
  return new TextEncoder().encode(spaced).length;
};
export function checkBaselineRequest(id: string, data: BaselineData) {
  if (new TextEncoder().encode(JSON.stringify({ id, data })).length > 2_000_000)
    throw new Error(
      '기준선 요청 용량(2MB)을 넘었어요. 업무 정의나 배정 범위를 정리한 뒤 다시 저장해 주세요. 아직 저장되지 않았어요.',
    );
}
export function checkDemoDocuments(records: StoredDocument[], data: StoredDocument['data'], replacing?: string) {
  const remaining = records.filter(record => record.id !== replacing);
  if (remaining.length >= contract.documents)
    throw new Error(`문서는 공간당 ${contract.documents}개까지 보관할 수 있어요.`);
  if (remaining.reduce((sum, record) => sum + documentBytes(record.data), 0) + documentBytes(data) > 32 * 1024 * 1024)
    throw new Error(
      '공간의 문서 보관 용량(32MB)을 넘었어요. 불필요한 초안이나 확정본을 내려받아 정리한 뒤 다시 시도해 주세요.',
    );
}

export function commonWorkdayDelta(before: string, after: string, holidays: string[]): number | null {
  if (!before || !after) return null;
  if (before === after) return 0;
  const sign = before < after ? 1 : -1,
    from = sign > 0 ? before : after,
    to = sign > 0 ? after : before;
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  let total = Math.floor(days / 7) * 5;
  for (let i = 1; i <= days % 7; i++) if (!isWeekend(addDays(from, Math.floor(days / 7) * 7 + i))) total++;
  total -= new Set(holidays.filter(date => from < date && date <= to && !isWeekend(date))).size;
  return sign * total;
}
export type BaselineTaskDifference = {
  before?: BaselineTask;
  after?: BaselineTask;
  change: 'same' | 'added' | 'deleted';
  start: number | null;
  end: number | null;
};
export type BaselineMMComparison = {
  title: string;
  number?: string;
  months: Record<string, { before: BaselineMonth; after: BaselineMonth; minutes: number; unknown: boolean }>;
};
export type BaselineComparison = {
  hoursPerMonth: number;
  originalHours: number;
  months: string[];
  tasks: BaselineTaskDifference[];
  people: BaselineMMComparison[];
  taskMM: BaselineMMComparison[];
};
export function compareBaseline(saved: BaselineData, current: BaselineData, holidays: string[]): BaselineComparison {
  const months = [...new Set([...saved.months, ...current.months])].sort();
  const links = (data: BaselineData) => data.rows.find(row => row.rowKind === 'links')?.taskIds ?? [];
  const oldTasks = new Map(links(saved).map((id, i) => [id, saved.tasks[i]]));
  const newTasks = new Map(links(current).map((id, i) => [id, current.tasks[i]]));
  const taskIds = [...new Set([...oldTasks.keys(), ...newTasks.keys()])];
  const tasks = taskIds.map(id => {
    const before = oldTasks.get(id),
      after = newTasks.get(id);
    return {
      before,
      after,
      change: !before ? ('added' as const) : !after ? ('deleted' as const) : ('same' as const),
      start: before && after ? commonWorkdayDelta(before.start, after.start, holidays) : null,
      end: before && after ? commonWorkdayDelta(before.end, after.end, holidays) : null,
    };
  });
  const mm = (
    title: string,
    before: BaselineMonths = {},
    after: BaselineMonths = {},
    number?: string,
  ): BaselineMMComparison => ({
    title,
    number,
    months: Object.fromEntries(
      months.map(month => {
        const a = baselineMonth(before, month),
          b = baselineMonth(after, month);
        return [
          month,
          {
            before: a,
            after: b,
            minutes: (Math.round(b.minutes * 100) - Math.round(a.minutes * 100)) / 100,
            unknown: a.unknown || b.unknown,
          },
        ];
      }),
    ),
  });
  const oldPeople = new Map(saved.rows.filter(row => row.rowKind === 'person').map(row => [row.personId, row]));
  const newPeople = new Map(current.rows.filter(row => row.rowKind === 'person').map(row => [row.personId, row]));
  return {
    hoursPerMonth: current.hoursPerMonth,
    originalHours: saved.hoursPerMonth,
    months,
    tasks,
    people: [...new Set([...oldPeople.keys(), ...newPeople.keys()])].map(id =>
      mm(newPeople.get(id)?.title ?? oldPeople.get(id)!.title, oldPeople.get(id)?.monthly, newPeople.get(id)?.monthly),
    ),
    taskMM: taskIds.map(id => {
      const label = newTasks.get(id) ?? oldTasks.get(id)!;
      return mm(label.title, oldTasks.get(id)?.monthly, newTasks.get(id)?.monthly, label.number);
    }),
  };
}
