import { limits } from './boardContract';
import { ensurePlan } from './scheduling';
import { validateLocalBoard } from './validateLocalBoard';
import { hasAssignment, type Board, type ScheduledTask, type Task } from './types';

export const hierarchyMessages = {
  move: (a: string, b: string) =>
    `놓으면 ‘${a}’의 담당·일정은 새 하위 업무 ‘${a}’로 옮겨지고, ‘${b}’는 그 아래에 들어가요. 날짜는 그대로예요.`,
  // The task form saves instead of dropping, so it names the action the user takes there.
  moveOnSave: (a: string, b: string) =>
    `저장하면 ‘${a}’의 담당·일정은 새 하위 업무 ‘${a}’로 옮겨지고, ‘${b}’는 그 아래에 들어가요. 날짜는 그대로예요.`,
  create: (a: string) =>
    `저장하면 ‘${a}’의 담당·일정이 이 업무로 옮겨지고, ‘${a}’는 하위 업무를 묶는 요약 업무가 돼요. 날짜는 그대로예요.`,
  saved: (a: string, b: string) => `‘${a}’의 담당·일정을 하위 업무로 옮기고 ‘${b}’를 넣었어요.`,
  depth: '여기에는 넣을 수 없어요 · 업무 계층은 카테고리 아래 최대 3단계예요.',
  count: `여기에는 넣을 수 없어요 · 새 하위 업무를 만들 자리가 없어요. (최대 ${limits.tasks}개)`,
  cycle: '여기에는 넣을 수 없어요 · 자기 하위 업무 아래로는 옮길 수 없어요.',
  milestoneParent: '여기에는 넣을 수 없어요 · 마일스톤 아래에는 하위 업무를 둘 수 없어요.',
};

export type TreeRow = { task: Task; depth: number; number: string; ancestors: string[]; summary: boolean };
export const taskCollapseKey = (id: string) => `task:${id}`;
export function taskTree(board: Board): TreeRow[] {
  const children = new Map<string | null, Task[]>();
  for (const task of board.tasks) {
    const parent = task.parentId ?? null,
      siblings = children.get(parent);
    if (siblings) siblings.push(task);
    else children.set(parent, [task]);
  }
  const rows: TreeRow[] = [];
  const visit = (task: Task, number: string, ancestors: string[]) => {
    const nested = children.get(task.id) ?? [];
    rows.push({ task, number, depth: ancestors.length + 1, ancestors, summary: nested.length > 0 });
    nested.forEach((child, i) => visit(child, `${number}.${i + 1}`, [...ancestors, task.id]));
  };
  board.categories.forEach((category, i) =>
    (children.get(null) ?? [])
      .filter(t => t.categoryId === category.id)
      .forEach((task, j) => visit(task, `${i + 1}.${j + 1}`, [])),
  );
  return rows;
}
export function descendants(board: Board, id: string): Set<string> {
  return new Set(
    taskTree(board)
      .filter(row => row.ancestors.includes(id))
      .map(row => row.task.id),
  );
}
export function summaryIds(board: Board) {
  return new Set(board.tasks.flatMap(task => (task.parentId ? [task.parentId] : [])));
}
// Why a new child cannot go under this row; buttons explain it before the form opens.
export function childBlock(board: Board, row: Pick<TreeRow, 'task' | 'depth'>): string {
  if (row.task.milestone) return hierarchyMessages.milestoneParent;
  if (row.depth >= limits.taskDepth) return hierarchyMessages.depth;
  if (board.tasks.length >= limits.tasks) return hierarchyMessages.count;
  return '';
}
export type TaskStatus = NonNullable<Task['status']>;
export const statusLabels: Record<TaskStatus, string> = { todo: '대기', doing: '진행', done: '완료' };
// Status colors are distinct from the person palette and keep white bar labels readable.
export const statusColors: Record<TaskStatus, string> = { todo: '#7b867e', doing: '#2d6fc4', done: '#2c7a50' };
export type TaskRollup = {
  progress: number;
  dates: string[];
  start?: string;
  end?: string;
  leaves: number;
  status: TaskStatus;
};
export function taskRollups(board: Board, schedule: Record<string, ScheduledTask>) {
  const rows = taskTree(board),
    result = new Map<string, TaskRollup>();
  for (const row of rows.filter(row => row.summary)) {
    const leaves = rows.filter(child => !child.summary && child.ancestors.includes(row.task.id));
    const work = leaves.filter(({ task }) => !task.milestone);
    const assigned = work.flatMap(({ task }) => {
      const s = schedule[task.id];
      if (!hasAssignment(task) || !s) return [];
      const dates = [...new Set(s.personDates ? Object.values(s.personDates).flat() : s.dates)].sort();
      return dates.length ? [{ task, dates }] : [];
    });
    const dates = [...new Set(assigned.flatMap(item => item.dates))].sort();
    // Milestones bound the summary span but are not worked days and carry no progress.
    const span = [...dates, ...leaves.flatMap(({ task }) => (task.milestone ? [task.earliestStart] : []))].sort();
    const weight = assigned.reduce((n, item) => n + item.dates.length, 0);
    const progress = weight
      ? assigned.reduce((n, { task, dates }) => n + (task.progress ?? 0) * dates.length, 0) / weight
      : work.reduce((n, { task }) => n + (task.progress ?? 0), 0) / (work.length || 1);
    const states = leaves.map(({ task }) => task.status ?? 'todo');
    result.set(row.task.id, {
      progress: Math.round(progress),
      dates,
      start: span[0],
      end: span.at(-1),
      leaves: leaves.length,
      status: states.every(state => state === 'done')
        ? 'done'
        : states.some(state => state !== 'todo')
          ? 'doing'
          : 'todo',
    });
  }
  return result;
}

export type TaskPlacement = { parentId: string | null; categoryId: string; targetId?: string; after?: boolean };
export type HierarchyChange = {
  board: Board;
  message?: string;
  savedMessage?: string;
  transferredFrom?: string;
  transferredTo?: string;
};
const assignmentFields = [
  'assigneeIds',
  'duration',
  'allocations',
  'participation',
  'load',
  'progress',
  'earliestStart',
  'status',
] as const;

// This edits the existing plan's references only; scheduling stays in the unchanged engine.
function transferAssignment(board: Board, parentId: string, childId: string): Board {
  const parent = board.tasks.find(t => t.id === parentId)!;
  const tasks = board.tasks.map(task => {
    if (task.id !== parentId && task.id !== childId) return task;
    const next = { ...task };
    for (const key of assignmentFields) {
      delete (next as unknown as Record<string, unknown>)[key];
      if (task.id === childId && Object.hasOwn(parent, key))
        (next as unknown as Record<string, unknown>)[key] = structuredClone(parent[key]);
    }
    if (task.id === parentId) Object.assign(next, { assigneeIds: [], duration: null, earliestStart: '' });
    return next;
  });
  return {
    ...board,
    tasks,
    plan: board.plan!.map(part => (part.taskId === parentId ? { ...part, taskId: childId } : part)),
  };
}

export function placeTask(board: Board, task: Task, placement: TaskPlacement, transferId: string): HierarchyChange {
  const existing = board.tasks.find(t => t.id === task.id);
  const subtree = existing ? descendants(board, task.id) : new Set<string>();
  const parent = board.tasks.find(t => t.id === placement.parentId);
  if (placement.parentId && (!parent || subtree.has(parent.id) || parent.id === task.id))
    throw new Error(parent ? hierarchyMessages.cycle : '상위 업무가 존재하지 않습니다.');
  if (parent?.milestone) throw new Error(hierarchyMessages.milestoneParent);
  const transferring = parent && hasAssignment(parent);
  // A milestone cannot hold an assignment, so it is placed like a moved task: after a new child that does.
  const receives = !existing && !task.milestone;
  const added = Number(!existing) + Number(Boolean(transferring && !receives));
  if (board.tasks.length + added > limits.tasks) throw new Error(hierarchyMessages.count);
  const tree = taskTree(board);
  const depth = parent ? tree.find(row => row.task.id === parent.id)!.depth + 1 : 1;
  const height = existing
    ? Math.max(...tree.filter(row => row.task.id === task.id || subtree.has(row.task.id)).map(row => row.depth)) -
      tree.find(row => row.task.id === task.id)!.depth
    : 0;
  if (depth + height > limits.taskDepth) throw new Error(hierarchyMessages.depth);
  const categoryId = parent?.categoryId ?? placement.categoryId;
  // Freeze implicit priority before moving existing work or transferring assignments.
  // A new unassigned row cannot change dates; leave its plan untouched so ordinary
  // additions can still merge with another editor's unrelated changes.
  const needsPlan = existing || transferring || hasAssignment(task);
  let next: Board = board.plan || !needsPlan ? { ...board, tasks: [...board.tasks] } : ensurePlan(board);
  let moving = { ...task, categoryId };
  if ((existing?.parentId ?? null) !== placement.parentId || !existing)
    moving = { ...moving, ...(placement.parentId ? { parentId: placement.parentId } : { parentId: null }) };
  const block = [moving, ...tree.filter(row => subtree.has(row.task.id)).map(row => ({ ...row.task, categoryId }))];
  let remaining = next.tasks.filter(t => t.id !== task.id && !subtree.has(t.id));
  const target =
    placement.targetId && !subtree.has(placement.targetId) && placement.targetId !== task.id
      ? remaining.find(t => t.id === placement.targetId)
      : undefined;
  let index = remaining.length;
  if (target) {
    index = remaining.findIndex(t => t.id === target.id);
    if (placement.after) {
      const nested = descendants(board, target.id);
      index = Math.max(...remaining.map((t, i) => (t.id === target.id || nested.has(t.id) ? i : -1))) + 1;
    }
  } else if (parent) {
    const nested = descendants(board, parent.id);
    index = Math.max(...remaining.map((t, i) => (t.id === parent.id || nested.has(t.id) ? i : -1))) + 1;
  } else {
    const last = remaining.reduce((found, t, i) => (t.categoryId === categoryId ? i : found), -1);
    if (last >= 0) index = last + 1;
  }
  remaining.splice(index, 0, ...block);
  next = { ...next, tasks: remaining };
  if (transferring && parent) {
    const childId = receives ? task.id : transferId;
    if (!receives) {
      if (next.tasks.some(t => t.id === childId) || next.tasks.some(t => t.allocations?.some(a => a.id === childId)))
        throw new Error('새 하위 업무 ID가 중복됩니다. 다시 이동해 주세요.');
      const child: Task = {
        id: childId,
        title: parent.title,
        type: parent.type,
        categoryId,
        parentId: parent.id,
        code: '',
        notes: '',
        assigneeIds: [],
        duration: null,
        earliestStart: '',
      };
      const at = next.tasks.findIndex(t => t.id === parent.id) + 1;
      next = { ...next, tasks: [...next.tasks.slice(0, at), child, ...next.tasks.slice(at)] };
    }
    next = transferAssignment(next, parent.id, childId);
    validateLocalBoard(next);
    return {
      board: next,
      message: receives ? hierarchyMessages.create(parent.title) : hierarchyMessages.move(parent.title, task.title),
      savedMessage: hierarchyMessages.saved(parent.title, task.title),
      transferredFrom: parent.id,
      transferredTo: childId,
    };
  }
  validateLocalBoard(next);
  return { board: next };
}

export function deleteTaskTree(board: Board, id: string): Board {
  const removed = descendants(board, id);
  removed.add(id);
  // Keep the original plan in the edit draft, as ordinary task deletion does.
  // Planner.commit (and conflict recovery) reconciles removed references once
  // before validation and saving; eagerly doing it here hides the deletion intent.
  return { ...board, tasks: board.tasks.filter(task => !removed.has(task.id)) };
}

export function editTask(board: Board, task: Task, transferId: string): HierarchyChange {
  const previous = board.tasks.find(t => t.id === task.id);
  if (previous && previous.categoryId === task.categoryId && (previous.parentId ?? null) === (task.parentId ?? null)) {
    const next = { ...board, tasks: board.tasks.map(t => (t.id === task.id ? task : t)) };
    validateLocalBoard(next);
    return { board: next };
  }
  return placeTask(board, task, { parentId: task.parentId ?? null, categoryId: task.categoryId }, transferId);
}
