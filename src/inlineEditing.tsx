import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { equal, type Commit, type EditIntent } from './editing';
import { inlineAssignment } from './inlineEdits';
import { setMilestoneDate } from './milestones';
import type { Board, BoardState, Task } from './types';

export type CellEdit = {
  taskId: string;
  field:
    'title' | 'owner' | 'deliverable' | 'acceptance' | 'progress' | 'status' | 'duration' | 'start' | 'milestoneDate';
};
export type CellResult = { kind: 'saved' | 'recovery' | 'access' } | { kind: 'retry'; message: string };
type OpenCell = {
  taskId: string;
  removed: () => void;
  dirty: () => boolean;
  submit: () => Promise<boolean>;
  cancel: () => void;
};
const assignmentFields = ['assigneeIds', 'duration', 'earliestStart', 'allocations', 'participation'] as const;
function cellValue(task: Task, field: CellEdit['field']) {
  if (field === 'duration' || field === 'start') return assignmentFields.map(key => task[key]);
  return task[field === 'milestoneDate' ? 'earliestStart' : field];
}
function changeCell(state: BoardState, edit: CellEdit, value: string): { board: Board; intent?: EditIntent } {
  const board = state.data,
    task = board.tasks.find(t => t.id === edit.taskId)!;
  if (edit.field === 'duration' || edit.field === 'start')
    return inlineAssignment(
      board,
      state.schedule,
      task,
      edit.field === 'duration' ? { duration: Number(value) } : { date: value },
    );
  if (edit.field === 'milestoneDate') return { board: setMilestoneDate(board, task.id, value) };
  const field = edit.field;
  const next = { ...task };
  if (field === 'progress') next.progress = Number(value);
  else if (field === 'status') next.status = value as Task['status'];
  else if (field === 'title') next.title = value.trim();
  else if (value) next[field] = value;
  else delete next[field];
  return { board: { ...board, tasks: board.tasks.map(t => (t.id === task.id ? next : t)) } };
}
const names: Record<CellEdit['field'], string> = {
  title: '업무명',
  owner: '책임',
  deliverable: '산출물',
  acceptance: '완료 기준',
  progress: '진행률',
  status: '상태',
  duration: '근무일',
  start: '시작일',
  milestoneDate: '마일스톤 날짜',
};

export function useInlineEditing({
  current,
  commit,
  recover,
}: {
  current: () => BoardState | null;
  commit: Commit;
  recover: (base: Board, data: Board, description: string, intent?: EditIntent) => void;
}) {
  const cells = useRef(new Map<symbol, OpenCell>());
  const [active, setActive] = useState(false);
  const latest = useRef({ current, commit, recover });
  latest.current = { current, commit, recover };
  const changed = () => setActive(cells.current.size > 0);
  const leave = async () => {
    for (const cell of [...cells.current.values()]) if (!(await cell.submit())) return false;
    return true;
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (![...cells.current.values()].some(cell => cell.dirty())) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const link = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !cells.current.size
      )
        return;
      const anchor = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
      if (!anchor || anchor.download || (anchor.target && anchor.target !== '_self')) return;
      const url = new URL(anchor.href, location.href);
      if (
        url.origin !== location.origin ||
        (url.pathname === location.pathname && url.search === location.search && url.hash)
      )
        return;
      event.preventDefault();
      void leaveRef.current().then(ok => {
        if (ok) location.assign(url.href);
      });
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', link, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', link, true);
    };
  }, []);
  const save = async (opened: BoardState, edit: CellEdit, value: string): Promise<CellResult> => {
    try {
      const original = opened.data.tasks.find(t => t.id === edit.taskId)!;
      const description = `${names[edit.field]} 변경 · ${original.title}`;
      for (let attempt = 0; attempt < 3; attempt++) {
        const now = latest.current.current();
        if (!now?.access?.canEdit) return { kind: 'access' };
        const live = now.data.tasks.find(t => t.id === edit.taskId);
        const proposed = changeCell(opened, edit, value);
        const proposedTask = proposed.board.tasks.find(t => t.id === edit.taskId)!;
        if (
          !live ||
          (!equal(cellValue(original, edit.field), cellValue(live, edit.field)) &&
            !equal(cellValue(proposedTask, edit.field), cellValue(live, edit.field)))
        ) {
          latest.current.recover(opened.data, proposed.board, description, proposed.intent);
          return { kind: 'recovery' };
        }
        const change = changeCell(now, edit, value);
        if (equal(change.board, now.data)) return { kind: 'saved' };
        let conflict = false;
        let result: CellResult = { kind: 'retry', message: '다른 저장이 진행 중이에요. 잠시 후 다시 시도해 주세요.' };
        const saved = await latest.current.commit(change.board, description, {
          intent: change.intent,
          expectedRevision: now.revision,
          base: now.data,
          onFailure: failure => {
            result = failure;
          },
          onConflict: () => {
            conflict = true;
          },
        });
        if (saved) return { kind: 'saved' };
        if (!conflict) return result;
      }
      return { kind: 'retry', message: '다른 변경이 계속 들어오고 있어요. 입력은 남겨 두었으니 다시 저장해 주세요.' };
    } catch (error) {
      return { kind: 'retry', message: error instanceof Error ? error.message : '이 값으로 바꿀 수 없어요.' };
    }
  };
  return {
    active,
    leave,
    reconcile: (state: BoardState) => {
      const ids = new Set(state.data.tasks.map(t => t.id));
      for (const cell of [...cells.current.values()]) if (!ids.has(cell.taskId)) cell.removed();
    },
    current: () => latest.current.current(),
    save,
    register: (cell: OpenCell) => {
      const key = Symbol();
      cells.current.set(key, cell);
      changed();
      return () => {
        cells.current.delete(key);
        changed();
      };
    },
    clear: () => {
      for (const cell of [...cells.current.values()]) cell.cancel();
      cells.current.clear();
      changed();
    },
  };
}
export const InlineEditingContext = createContext<ReturnType<typeof useInlineEditing> | null>(null);
export function useInlineEditor() {
  const value = useContext(InlineEditingContext);
  if (!value) throw new Error('칸 편집은 일정표 안에서만 사용할 수 있어요.');
  return value;
}
