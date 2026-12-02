import { limits } from './boardContract';
import {
  calculateSchedule,
  createMovePlan,
  editIndependentAssignments,
  prepareEdit,
  resizeScope,
  setOverlapMode,
  unassignScope,
} from './scheduling';
import { reorderRows, type RowItem, type RowPlacement } from './rowOrder';
import { validateLocalBoard } from './validateLocalBoard';
import { applyAssignment } from './assignmentChanges';
import { assignDateRange } from './rangeAssignment';
import { applyPersonChange, type PersonChange } from './personChanges';
import { withVacationDay } from './calendar';
import { personTaskDates, type Board, type Participation } from './types';
export type EditIntent =
  | { kind: 'row-order'; item: RowItem; target: string; after: boolean; placement?: RowPlacement; transferId?: string }
  | { kind: 'person'; change: PersonChange }
  | { kind: 'range'; taskId: string; people: string[]; start: string; end: string }
  | { kind: 'move'; taskId: string; people: string[]; date: string }
  | { kind: 'resize'; taskId: string; people: string[]; offset: number }
  | { kind: 'unassign'; taskId: string; people: string[] }
  | { kind: 'independent'; taskId: string; inputs: { personId: string; days: number; date: string }[] }
  | {
      kind: 'assignment';
      taskId: string;
      people: string[];
      duration: number;
      participation: Participation[];
      date: string;
      dateChanged: boolean;
      position: string;
    }
  | { kind: 'vacation-day'; date: string; people: string[]; rescheduling?: Record<string, boolean> }
  | { kind: 'overlap'; enabled: boolean };
export type CommitOptions = {
  base?: Board;
  onFailure?: (failure: { kind: 'retry'; message: string } | { kind: 'recovery' | 'access' }) => void;
  onConflict?: () => void;
  successMessage?: string;
  intent?: EditIntent;
  undo?: boolean;
  restore?: boolean;
  expectedRevision?: number;
  quickUndo?: boolean;
  recoveryId?: string;
};
export type Commit = (board: Board, description: string, options?: CommitOptions) => Promise<boolean>;
export type RecoveryDraft = {
  id: string;
  workspace: string;
  base: Board;
  data: Board;
  description: string;
  intent?: EditIntent;
  restore?: boolean;
  uncertain?: Board;
};
// JSONB can return object keys in a different order; array order is still meaningful.
const canonicalJson = (value: unknown) =>
  JSON.stringify(value, (_key, nested: unknown) =>
    nested && typeof nested === 'object' && !Array.isArray(nested)
      ? Object.fromEntries(Object.entries(nested).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : nested,
  );
export const equal = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const labels: Record<string, string> = {
  parentId: '상위 업무',
  owner: '책임',
  deliverable: '산출물',
  acceptance: '완료 기준',
  status: '상태',
  milestone: '마일스톤',
  load: '투입률',
  reschedule: '휴가 일정 자동 조정',
  progress: '진행률',
  title: '업무명',
  name: '이름',
  notes: '메모',
  code: '업무 코드',
  type: '업무 유형',
  categoryId: '카테고리',
  assigneeIds: '담당자',
  duration: '투입 일수',
  earliestStart: '시작일',
  color: '색상',
  start: '시작일',
  end: '종료일',
  label: '이름',
  allocations: '담당자별 배정',
  participation: '담당자별 투입',
  personId: '담당자',
  startDate: '기준일',
  allowOverlap: '겹치기 허용',
  hoursPerMonth: '월 환산 시간',
};
function mergeItem(
  base: Record<string, unknown>,
  draft: Record<string, unknown>,
  latest: Record<string, unknown>,
  name: string,
) {
  const result = { ...latest };
  for (const field of new Set([...Object.keys(base), ...Object.keys(draft)])) {
    if (equal(base[field], draft[field])) continue;
    if (!equal(latest[field], base[field]) && !equal(latest[field], draft[field]))
      throw new Error(
        `${name}: ${labels[field] ?? '내용'} 항목에 다른 사람의 변경이 있어요. 초안과 최신 내용을 비교해 주세요.`,
      );
    if (Object.hasOwn(draft, field)) result[field] = draft[field];
    else delete result[field];
  }
  return result;
}
function mergeRows(
  base: Record<string, unknown>[],
  draft: Record<string, unknown>[],
  latest: Record<string, unknown>[],
  field: string,
  section: string,
) {
  const id = (item: Record<string, unknown>) => String(item[field]);
  const old = new Map(base.map(item => [id(item), item])),
    next = new Map(draft.map(item => [id(item), item])),
    current = new Map(latest.map(item => [id(item), item]));
  for (const [key, prior] of old) {
    const proposed = next.get(key),
      live = current.get(key),
      name = String(proposed?.title ?? prior.title ?? proposed?.name ?? prior.name ?? prior.label ?? section);
    if (!proposed) {
      if (live && !equal(live, prior))
        throw new Error(`${name} 항목이 수정되어 삭제할 수 없어요. 최신 내용을 확인해 주세요.`);
      current.delete(key);
    } else if (!equal(prior, proposed)) {
      if (!live) throw new Error(`${name} 항목이 삭제되었어요. 초안을 복사한 뒤 새 항목으로 입력해 주세요.`);
      current.set(key, mergeItem(prior, proposed, live, name));
    }
  }
  for (const [key, item] of next)
    if (!old.has(key)) {
      const live = current.get(key);
      if (live && !equal(live, item))
        throw new Error(`${section}에 같은 항목이 이미 있어요. 최신 내용을 확인해 주세요.`);
      if (!live) current.set(key, item);
    }
  const common = new Set(base.filter(item => next.has(id(item))).map(id));
  const order = (rows: Record<string, unknown>[]) => rows.map(id).filter(key => common.has(key));
  let rows = [...current.values()];
  if (!equal(order(base), order(draft))) {
    if (!equal(order(latest), order(base)) && !equal(order(latest), order(draft)))
      throw new Error(`${section}의 순서를 다른 사람도 바꿨어요. 최신 순서를 확인해 주세요.`);
    const positions = new Map(draft.map((item, index) => [id(item), index]));
    rows = rows.sort((a, b) => (positions.get(id(a)) ?? Infinity) - (positions.get(id(b)) ?? Infinity));
  }
  return rows;
}
export function mergeDraft(base: Board, data: Board, latest: Board): Board {
  // Show a specific hierarchy conflict even when freezing an implicit plan also changed the draft.
  for (const task of data.tasks) {
    const old = base.tasks.find(t => t.id === task.id),
      current = latest.tasks.find(t => t.id === task.id);
    if (
      old &&
      current &&
      (old.parentId ?? null) !== (task.parentId ?? null) &&
      (current.parentId ?? null) !== (old.parentId ?? null) &&
      (current.parentId ?? null) !== (task.parentId ?? null)
    )
      throw new Error(`${task.title}: 상위 업무 항목에 다른 사람의 변경이 있어요. 초안과 최신 내용을 비교해 주세요.`);
  }
  if (!equal(base.plan, data.plan))
    throw new Error('배치 순서를 최신 일정에 자동으로 합칠 수 없어요. 보관된 초안을 확인해 다시 조정해 주세요.');
  const collections = ['tasks', 'people', 'categories', 'leaves', 'holidays', 'reservedTimes'] as const;
  const result = { ...latest };
  for (const collection of collections) {
    const rows = mergeRows(
      (base[collection] ?? []) as unknown as Record<string, unknown>[],
      (data[collection] ?? []) as unknown as Record<string, unknown>[],
      (latest[collection] ?? []) as unknown as Record<string, unknown>[],
      collection === 'holidays' ? 'date' : 'id',
      {
        tasks: '업무',
        people: '담당자',
        categories: '카테고리',
        leaves: '휴가',
        holidays: '휴무일',
        reservedTimes: '비워 두기',
      }[collection],
    );
    if (base[collection] !== undefined || data[collection] !== undefined || latest[collection] !== undefined)
      (result as unknown as Record<string, unknown>)[collection] = rows;
  }
  for (const field of ['name', 'startDate', 'allowOverlap', 'isExample', 'hoursPerMonth'] as const)
    if (!equal(base[field], data[field])) {
      if (!equal(latest[field], base[field]) && !equal(latest[field], data[field]))
        throw new Error(`${labels[field] ?? '워크스페이스 설정'}을 다른 사람도 바꿨어요. 최신 내용을 확인해 주세요.`);
      (result as unknown as Record<string, unknown>)[field] = data[field];
    }
  return prepareEdit(latest, result);
}
export function replayIntent(board: Board, intent: EditIntent, base: Board = board): Board {
  if (intent.kind === 'row-order') {
    const rows = intent.item.kind === 'category' ? board.categories : board.tasks;
    if (![intent.item.id, intent.target].every(id => rows.some(r => r.id === id)))
      throw new Error('이동할 항목이 삭제되거나 카테고리가 바뀌었어요. 최신 목록에서 다시 이동해 주세요.');
    if (intent.item.kind === 'task') {
      for (const id of [intent.item.id, intent.target]) {
        const old = base.tasks.find(t => t.id === id),
          current = board.tasks.find(t => t.id === id)!;
        if (old && (old.parentId ?? null) !== (current.parentId ?? null))
          throw new Error(
            `${current.title}: 상위 업무 항목에 다른 사람의 변경이 있어요. 초안과 최신 내용을 비교해 주세요.`,
          );
        if (old && old.categoryId !== current.categoryId)
          throw new Error(`${current.title}: 카테고리를 다른 사람도 바꿨어요. 최신 목록에서 다시 이동해 주세요.`);
      }
    }
    return reorderRows(board, intent.item, intent.target, intent.after, intent.placement, intent.transferId);
  }
  if (intent.kind === 'person') return applyPersonChange(board, intent.change).board;
  if (intent.kind === 'overlap') return setOverlapMode(board, intent.enabled);
  if (intent.kind === 'vacation-day') {
    if (board.holidays.some(h => h.date === intent.date))
      throw new Error('이 날짜가 회사 휴무일로 바뀌었어요. 최신 달력을 확인해 주세요.');
    const onDate = (source: Board) =>
      new Map(
        source.leaves
          .filter(l => l.start <= intent.date && l.end >= intent.date)
          .map(l => [l.personId, l.reschedule !== false]),
      );
    const previous = onDate(base),
      current = onDate(board),
      selected = new Map(current);
    for (const id of new Set([...previous.keys(), ...intent.people])) {
      const before = previous.get(id);
      const desired = intent.people.includes(id) ? (intent.rescheduling?.[id] ?? before ?? true) : undefined;
      if (before === desired) continue;
      if (current.get(id) !== before && current.get(id) !== desired)
        throw new Error('이 날짜의 휴가 설정을 다른 사람도 바꿨어요. 최신 휴가를 확인해 주세요.');
      if (desired === undefined) selected.delete(id);
      else {
        if (!board.people.some(p => p.id === id))
          throw new Error('휴가 담당자가 삭제되었어요. 담당자를 다시 선택해 주세요.');
        selected.set(id, desired);
      }
    }
    return prepareEdit(board, withVacationDay(board, intent.date, [...selected.keys()], Object.fromEntries(selected)));
  }
  const task = board.tasks.find(t => t.id === intent.taskId);
  if (!task) throw new Error('편집하던 업무가 삭제되었어요. 초안은 계속 보관됩니다.');
  const people = intent.kind === 'independent' ? intent.inputs.map(i => i.personId) : intent.people;
  if (people.some(id => !board.people.some(p => p.id === id)))
    throw new Error('선택한 담당자가 삭제되었어요. 담당자를 다시 선택해 주세요.');
  if (['move', 'resize', 'unassign'].includes(intent.kind) && people.some(id => !task.assigneeIds.includes(id)))
    throw new Error('선택한 담당자의 배정이 해제되었어요. 최신 배정을 확인해 주세요.');
  if (intent.kind === 'range') return assignDateRange(board, task.id, people, intent.start, intent.end);
  if (intent.kind === 'move') return createMovePlan(board, task.id, people)(intent.date);
  if (intent.kind === 'resize') return resizeScope(board, task.id, people, intent.offset);
  if (intent.kind === 'unassign') return unassignScope(board, task.id, people);
  if (intent.kind === 'independent') {
    const inputsFor = (source: Board) => {
      const task = source.tasks.find(t => t.id === intent.taskId),
        schedule = calculateSchedule(source)[intent.taskId];
      return (task?.assigneeIds ?? []).map(personId => {
        const dates = personTaskDates(task!, schedule, personId);
        return { personId, date: dates[0], days: dates.length };
      });
    };
    const merged = mergeRows(inputsFor(base), intent.inputs, inputsFor(board), 'personId', '담당자별 배정') as {
      personId: string;
      date: string;
      days: number;
    }[];
    return merged.length
      ? editIndependentAssignments(board, task.id, merged)
      : unassignScope(board, task.id, task.assigneeIds);
  }
  if (task.allocations)
    throw new Error('이 업무의 배정 방식이 바뀌었어요. 초안을 참고해 인원별 배정을 다시 확인해 주세요.');
  if (!['__keep', '__end', '__first'].includes(intent.position) && !board.tasks.some(t => t.id === intent.position))
    throw new Error('앞에 배치하려던 업무가 삭제되었어요. 순서를 다시 선택해 주세요.');
  return applyAssignment(board, intent);
}
export function recoverDraft(draft: RecoveryDraft, latest: Board): Board {
  if (draft.uncertain) {
    if (equal(draft.uncertain, latest)) return latest;
    throw new Error(
      '이전 저장의 응답을 받지 못해 이미 반영됐을 수 있어요. 중복 적용을 막기 위해 초안을 복사해 최신 일정과 직접 확인해 주세요.',
    );
  }
  if (draft.restore)
    throw new Error(
      '백업 복원은 최신 변경을 덮어쓸 수 있어 자동 재적용하지 않습니다. 백업 파일과 최신 내용을 확인해 다시 복원해 주세요.',
    );
  const board = draft.intent
    ? replayIntent(latest, draft.intent, draft.base)
    : mergeDraft(draft.base, draft.data, latest);
  const people = new Set(board.people.map(p => p.id)),
    categories = new Set(board.categories.map(c => c.id));
  if (
    board.tasks.some(t => !categories.has(t.categoryId) || t.assigneeIds.some(id => !people.has(id))) ||
    [...board.leaves, ...(board.reservedTimes ?? [])].some(r => !people.has(r.personId))
  )
    throw new Error('초안에 있는 담당자 또는 카테고리가 삭제되었어요. 최신 항목을 선택해 주세요.');
  if (
    board.tasks.length > limits.tasks ||
    board.people.length > limits.people ||
    board.categories.length > limits.categories ||
    board.leaves.length > limits.leaves ||
    (board.reservedTimes?.length ?? 0) > limits.reservedTimes ||
    board.holidays.length > limits.holidays
  )
    throw new Error('최신 데이터와 합치면 항목 수 제한을 초과합니다. 초안을 나누어 적용해 주세요.');
  validateLocalBoard(board);
  calculateSchedule(board);
  return board;
}
export function describeDraft(draft: RecoveryDraft): string {
  const lines = [draft.description];
  if (!equal(draft.base.hoursPerMonth, draft.data.hoursPerMonth))
    lines.push(`월 환산 시간: ${draft.data.hoursPerMonth ?? 160}시간`);
  const intent = draft.intent;
  const name = (id: string) =>
    draft.data.people.find(p => p.id === id)?.name ?? draft.base.people.find(p => p.id === id)?.name ?? id;
  if (intent?.kind === 'range')
    lines.push(`배정 구간: ${intent.start}~${intent.end} · ${intent.people.map(name).join(', ')}`);
  if (intent?.kind === 'independent')
    lines.push(...intent.inputs.map(input => `${name(input.personId)}: ${input.date}부터 ${input.days}일`));
  if (intent?.kind === 'assignment')
    lines.push(
      `담당자: ${intent.people.map(name).join(', ')} · ${intent.duration}일`,
      `시작일: ${intent.date || '자동 배정'}`,
    );
  if (intent?.kind === 'person')
    lines.push(
      `${(intent.change.personIds ?? [intent.change.personId]).map(name).join(', ')} · ${intent.change.mode === 'shift' && intent.change.shiftDays ? `${intent.change.from || '전체 일정'}부터 ${intent.change.shiftDays}업무일 미루기` : `${intent.change.start}~${intent.change.end}`} · ${intent.change.label}`,
    );

  const baseTasks = new Map(draft.base.tasks.map(t => [t.id, t]));
  for (const task of draft.data.tasks) {
    const old = baseTasks.get(task.id);
    if (equal(old, task)) continue;
    lines.push(`\n${old ? '업무 수정' : '업무 추가'}: ${task.title}`);
    for (const field of ['title', 'code', 'type', 'notes', 'owner', 'deliverable', 'acceptance'] as const)
      if ((!old && task[field]) || (old && !equal(old[field], task[field])))
        lines.push(`${labels[field]}: ${task[field] || '(비움)'}`);
    if ((old?.parentId ?? null) !== (task.parentId ?? null))
      lines.push(`상위 업무: ${draft.data.tasks.find(t => t.id === task.parentId)?.title ?? '(없음)'}`);
    if (!equal(old?.progress, task.progress)) lines.push(`진행률: ${task.progress ?? 0}%`);
    if (!equal(old?.assigneeIds, task.assigneeIds) || old?.duration !== task.duration)
      lines.push(
        `담당자: ${task.assigneeIds.map(id => draft.data.people.find(p => p.id === id)?.name ?? id).join(', ') || '미배정'} · ${task.duration ?? 0}일`,
      );
  }
  for (const task of draft.base.tasks)
    if (!draft.data.tasks.some(t => t.id === task.id)) lines.push(`\n업무 삭제: ${task.title}`);
  for (const key of ['people', 'categories', 'leaves', 'reservedTimes', 'holidays'] as const) {
    const before = draft.base[key] ?? [],
      after = draft.data[key] ?? [];
    if (!equal(before, after))
      lines.push(
        `\n${{ people: '담당자', categories: '카테고리', leaves: '휴가', reservedTimes: '비워 두기', holidays: '휴무일' }[key]}:\n` +
          after
            .map(item =>
              'personId' in item
                ? `${draft.data.people.find(p => p.id === item.personId)?.name ?? item.personId} · ${item.start}~${item.end} · ${item.label}${key === 'leaves' ? ('reschedule' in item && item.reschedule === false ? ' · 일정 유지' : ' · 일정 자동 조정') : ''}`
                : 'date' in item
                  ? `${item.date} · ${item.name}`
                  : item.name,
            )
            .join('\n'),
      );
  }
  if (draft.data.name !== draft.base.name) lines.push(`워크스페이스 이름: ${draft.data.name}`);
  return lines.join('\n');
}
