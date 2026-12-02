import { useRef, useState } from 'react';
import type { BoardState } from './types';
type Entry = { historyRevision: number; description: string };
type UndoStack = { revision: number; entries: Entry[] };
export function useQuickUndo(workspace: string, state: BoardState | null) {
  const [stacks, setStacks] = useState<Record<string, UndoStack>>({});
  const ref = useRef(stacks);
  ref.current = stacks;
  const set = (space: string, stack?: UndoStack) => {
    const next = { ...ref.current };
    if (stack?.entries.length) next[space] = stack;
    else delete next[space];
    ref.current = next;
    setStacks(next);
  };
  const current = stacks[workspace];
  const available = Boolean(
    state &&
    current?.entries.length &&
    state.revision === current.revision &&
    state.history[0]?.revision === current.entries.at(-1)?.historyRevision,
  );
  return {
    available,
    description: available ? current.entries.at(-1)!.description : '',
    revision: current?.revision,
    clear: (space = workspace) => set(space),
    saved: (space: string, previousRevision: number, result: BoardState, description: string) => {
      const old = ref.current[space];
      const entries = old?.revision === previousRevision ? old.entries : [];
      const remaining = new Set(result.history.map(h => h.revision));
      set(space, {
        revision: result.revision,
        entries: [
          ...entries.filter(e => remaining.has(e.historyRevision)),
          { historyRevision: previousRevision, description },
        ].slice(-50),
      });
    },
    undone: (space: string, result: BoardState, quick: boolean) => {
      const remaining = ref.current[space]?.entries.slice(0, -1) ?? [];
      set(
        space,
        quick && remaining.at(-1)?.historyRevision === result.history[0]?.revision
          ? { revision: result.revision, entries: remaining }
          : undefined,
      );
    },
  };
}
