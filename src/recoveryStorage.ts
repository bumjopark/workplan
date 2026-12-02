import { randomUuid } from './uuid';
import { describeDraft, type RecoveryDraft } from './editing';
import { calculateSchedule, prepareEdit } from './scheduling';
import type { Board } from './types';

const prefix = 'moa:recovery:';
const sharedPrefix = 'moa:shared-draft:';
const accountKey = `${prefix}account`;
const resetKey = 'moa:session-reset';
const sender = randomUuid();
let currentUser: string | null = null;
const key = (user: string, workspace: string) => `${prefix}2:${user}:${workspace}`;

function clearStoredDrafts() {
  try {
    for (const name of Object.keys(sessionStorage)) if (name.startsWith(prefix)) sessionStorage.removeItem(name);
  } catch {
    /* Storage may be disabled; currentUser still prevents stale writes. */
  }
}

export function setRecoveryUser(user: string | null) {
  currentUser = user;
  try {
    if (!user || sessionStorage.getItem(accountKey) !== user) clearStoredDrafts();
    if (user) sessionStorage.setItem(accountKey, user);
  } catch {
    /* A blocked storage falls back to the current planner's memory. */
  }
}

export function resetRecoverySession() {
  setRecoveryUser(null);
  clearSharedRecovery();
  try {
    localStorage.setItem(resetKey, randomUuid());
  } catch {
    /* BroadcastChannel also covers restricted storage. */
  }
  const channel = openResetChannel();
  if (channel) {
    channel.postMessage({ type: 'reset', sender });
    channel.close();
  }
}

function openResetChannel() {
  try {
    return typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(resetKey) : null;
  } catch {
    return null;
  }
}

export function listenRecoveryReset(onReset: () => void) {
  let handled = false;
  const reset = () => {
    if (handled) return;
    handled = true;
    setRecoveryUser(null);
    clearSharedRecovery();
    onReset();
  };
  const storage = (event: StorageEvent) => {
    if (event.key === resetKey && event.newValue) reset();
  };
  const channel = openResetChannel();
  if (channel)
    channel.onmessage = event => {
      if (event.data?.type === 'reset' && event.data.sender !== sender) reset();
    };
  window.addEventListener('storage', storage);
  return () => {
    channel?.close();
    window.removeEventListener('storage', storage);
  };
}

export function readRecovery(workspace: string, user: string | null): RecoveryDraft | null {
  if (!user || user !== currentUser) return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(key(user, workspace)) || 'null');
    if (value?.user !== user || value.draft?.workspace !== workspace) return null;
    return validateDraft(value.draft);
  } catch {
    return null;
  }
}

function validateDraft(draft: RecoveryDraft): RecoveryDraft | null {
  try {
    if (typeof draft.id !== 'string' || typeof draft.description !== 'string') return null;
    // A draft can precede prepareEdit's plan reconciliation; preserve that format.
    for (const board of [draft.base, draft.data]) {
      if (
        !board ||
        !(['tasks', 'people', 'categories', 'leaves', 'holidays'] as const).every(field => Array.isArray(board[field]))
      )
        return null;
      if (
        board.tasks.some(
          (task: Board['tasks'][number]) =>
            !task ||
            typeof task.title !== 'string' ||
            typeof task.notes !== 'string' ||
            !Array.isArray(task.assigneeIds),
        )
      )
        return null;
    }
    calculateSchedule(draft.base);
    // A failed deletion still carries the original plan. Validate the same
    // reconciled representation that commit sends, retaining the original intent.
    calculateSchedule(prepareEdit(draft.base, draft.data));
    describeDraft(draft);
    return draft;
  } catch {
    return null;
  }
}

export function storeRecovery(workspace: string, user: string | null, draft: RecoveryDraft | null) {
  if (!user || user !== currentUser) return false;
  try {
    if (draft) sessionStorage.setItem(key(user, workspace), JSON.stringify({ user, draft }));
    else sessionStorage.removeItem(key(user, workspace));
    return true;
  } catch {
    return false;
  }
}

// Never load a shared draft until /api/state confirms its current editor session.
// One draft per workspace per tab, for at most 24 hours (or until the tab closes).
export function clearSharedRecovery(workspace?: string, share?: string) {
  try {
    for (const name of Object.keys(sessionStorage))
      if (name.startsWith(sharedPrefix)) {
        let value;
        try {
          value = JSON.parse(sessionStorage.getItem(name) || 'null');
        } catch {
          /* Remove malformed entries. */
        }
        if (
          (!workspace && !share) ||
          name === sharedPrefix + workspace ||
          value?.share === share ||
          !value ||
          value.expires <= Date.now()
        )
          sessionStorage.removeItem(name);
      }
  } catch {
    /* Restricted storage has no recoverable draft. */
  }
}

export function readSharedRecovery(workspace: string, scope: string): RecoveryDraft | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(sharedPrefix + workspace) || 'null');
    if (
      value?.scope !== scope ||
      value?.draft?.workspace !== workspace ||
      !Number.isFinite(value.expires) ||
      value.expires <= Date.now()
    ) {
      clearSharedRecovery(workspace);
      return null;
    }
    const draft = validateDraft(value.draft);
    if (!draft) clearSharedRecovery(workspace);
    return draft;
  } catch {
    clearSharedRecovery(workspace);
    return null;
  }
}

export function storeSharedRecovery(
  workspace: string,
  scope: string | null,
  share: string,
  draft: RecoveryDraft | null,
): boolean {
  if (!draft) {
    clearSharedRecovery(workspace);
    return true;
  }
  if (!scope) return false;
  try {
    sessionStorage.setItem(
      sharedPrefix + workspace,
      JSON.stringify({ scope, share, draft, expires: Date.now() + 24 * 60 * 60 * 1000 }),
    );
    return true;
  } catch {
    return false;
  }
}
