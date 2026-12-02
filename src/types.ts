import { randomUuid } from './uuid';
export type Person = { dailyMinutes?: number; id: string; name: string; color: string };
export type Category = { id: string; name: string };
export type Participation = { personId: string; startDay: number; days: number };
export type Allocation = { id: string; assigneeIds: string[]; duration: number; earliestStart: string };
export type Task = {
  parentId?: string | null;
  owner?: string;
  deliverable?: string;
  acceptance?: string;
  milestone?: true;
  load?: Record<string, number>;
  progress?: number;
  allocations?: Allocation[];
  participation?: Participation[];
  id: string;
  code: string;
  type: string;
  title: string;
  categoryId: string;
  assigneeIds: string[];
  duration: number | null;
  earliestStart: string;
  status?: 'todo' | 'doing' | 'done';
  notes: string;
};
export type Leave = { reschedule?: boolean; id: string; personId: string; start: string; end: string; label: string };
export type ReservedTime = { id: string; personId: string; start: string; end: string; label: string };
export type PlanPart = { taskId: string; days: number; notBefore?: string };
export type Board = {
  hoursPerMonth?: number;
  reservedTimes?: ReservedTime[];
  allowOverlap?: boolean;
  plan?: PlanPart[];
  name: string;
  startDate: string;
  people: Person[];
  categories: Category[];
  tasks: Task[];
  leaves: Leave[];
  holidays: { date: string; name: string }[];
  isExample: boolean;
};
export type ScheduledTask = { start: string; end: string; dates: string[]; personDates?: Record<string, string[]> };
export type BoardState = {
  scheduleWarning?: string;
  access?: {
    canEdit: boolean;
    canShare: boolean;
    isOwner: boolean;
    canUnlock?: boolean;
    editorSession?: boolean;
    editAccessVersion?: string;
    draftScope?: string | null;
    kind: 'demo' | 'personal' | 'archive';
  };
  revision: number;
  data: Board;
  schedule: Record<string, ScheduledTask>;
  updatedAt: string;
  history: { revision: number; description: string; createdAt: string }[];
};
export const uid = randomUuid;
export const day = (value: string) => new Date(value + 'T12:00:00');
export const iso = (value: Date) =>
  `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
export const today = () => iso(new Date());
export const addDays = (value: string, amount: number) => {
  const d = day(value);
  d.setDate(d.getDate() + amount);
  return iso(d);
};
export const shortDate = (value: string) => {
  const d = day(value);
  return `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`;
};
export const isWeekend = (value: string) => [0, 6].includes(day(value).getDay());
export const weekdayName = (value: string) => '일월화수목금토'[day(value).getDay()];
export const hasAssignment = (task: Task): task is Task & { duration: number } =>
  task.assigneeIds.length > 0 && typeof task.duration === 'number';
export const withoutAssignment = (task: Task): Task => ({
  ...task,
  assigneeIds: [],
  duration: null,
  earliestStart: '',
  participation: undefined,
  allocations: undefined,
  load: undefined,
});
export const toggled = <T>(values: Set<T>, value: T) => {
  const next = new Set(values);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
};
export const colors = ['#5B8DEF', '#AA79D9', '#D5A83C', '#43A58F', '#E57C83', '#DE924F', '#6C7ED1', '#BB77A0'];

// Participation uses task working-day positions, so it follows moves and split plans.
export const participationFor = (task: Task, personId: string): Participation =>
  task.allocations?.some(a => a.assigneeIds.includes(personId))
    ? { personId, startDay: 1, days: task.allocations.find(a => a.assigneeIds.includes(personId))!.duration }
    : (task.participation?.find(p => p.personId === personId) ?? { personId, startDay: 1, days: task.duration ?? 0 });
export const activePeople = (task: Task, workDay = 1) =>
  task.assigneeIds.filter(id => {
    const p = participationFor(task, id);
    return workDay >= p.startDay && workDay < p.startDay + p.days;
  });
export const normalizeParticipation = (task: Task): Task => {
  if (task.load)
    task = {
      ...task,
      load: Object.fromEntries(Object.entries(task.load).filter(([id]) => task.assigneeIds.includes(id))),
    };
  if (task.allocations) {
    if (!task.assigneeIds.length) return withoutAssignment(task);
    const allocations = task.allocations
      .map(a => ({ ...a, assigneeIds: a.assigneeIds.filter(id => task.assigneeIds.includes(id)) }))
      .filter(a => a.assigneeIds.length);
    const added = task.assigneeIds.filter(id => !allocations.some(a => a.assigneeIds.includes(id)));
    for (const id of added)
      allocations.push({
        id: `alloc-${uid()}`,
        assigneeIds: [id],
        duration: task.duration ?? 1,
        earliestStart: task.earliestStart,
      });
    return { ...task, allocations, duration: Math.max(...allocations.map(a => a.duration)), participation: undefined };
  }
  if (!task.participation) return task;
  if (!hasAssignment(task)) return { ...task, participation: undefined };
  return {
    ...task,
    participation: task.participation
      .filter(p => task.assigneeIds.includes(p.personId))
      .map(p => {
        const startDay = Math.min(p.startDay, task.duration);
        return { ...p, startDay, days: Math.min(p.days, task.duration - startDay + 1) };
      }),
  };
};
// Full-time participation is the default, so only partial loads are shown.
export const loadSuffix = (task: Task, personId: string) =>
  task.load?.[personId] !== undefined && task.load[personId] !== 100 ? ` ${task.load[personId]}%` : '';
export const personNames = (board: Board, ids: string[], separator = ', ') =>
  ids.map(id => board.people.find(p => p.id === id)?.name).join(separator);
export const participationLabel = (board: Board, task: Task) =>
  task.assigneeIds
    .map(id => `${board.people.find(p => p.id === id)?.name} ${participationFor(task, id).days}일`)
    .join(' · ');
export const personTaskDates = (task: Task, scheduled: ScheduledTask | undefined, personId?: string) =>
  !scheduled
    ? []
    : personId
      ? (scheduled.personDates?.[personId] ?? (task.assigneeIds.includes(personId) ? scheduled.dates : []))
      : scheduled.dates;

// Old vacations block work by default; display-only vacations remain visible.
export const scheduleAbsences = (board: Pick<Board, 'leaves' | 'reservedTimes'>) => [
  ...board.leaves.filter(l => l.reschedule !== false),
  ...(board.reservedTimes ?? []),
];
