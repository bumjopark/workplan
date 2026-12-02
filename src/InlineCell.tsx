import './inline.css';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { BoardState } from './types';
import { useInlineEditor, type CellEdit } from './inlineEditing';
import { statusLabels } from './taskHierarchy';

// The opening snapshot belongs to this cell, while the table continues receiving live updates.
export function InlineCell({
  label,
  display,
  type = 'text',
  editable,
  disabled = false,
  title,
  className = '',
  maxLength,
  min,
  max,
  fallback,
  validate,
  edit,
  onNavigate,
}: {
  label: string;
  display: ReactNode;
  value: string;
  type?: 'text' | 'textarea' | 'number' | 'date' | 'status';
  editable: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
  maxLength?: number;
  min?: number | string;
  max?: number | string;
  fallback?: (anchor: HTMLElement) => void;
  validate?: (value: string) => string;
  edit: CellEdit;
  onNavigate?: (from: HTMLElement, direction: 'up' | 'down') => void;
}) {
  const editor = useInlineEditor();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const session = useRef<{ base: BoardState; original: string; draft: string } | null>(null);
  const pending = useRef<Promise<boolean> | null>(null);
  const unregister = useRef<(() => void) | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const choices = useRef<HTMLSpanElement>(null);
  const restoreFocus = useRef(false);
  const alive = useRef(true);
  const errorId = useId();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      unregister.current?.();
    };
  }, []);
  useEffect(() => {
    if (draft !== null) {
      if (type === 'status') choices.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
      else {
        field.current?.focus();
        if (type === 'text' || type === 'textarea') field.current?.select();
      }
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      button.current?.focus();
    }
  }, [draft === null]);
  const close = (focus = true) => {
    session.current = null;
    unregister.current?.();
    unregister.current = null;
    if (!alive.current) return;
    restoreFocus.current = focus;
    setDraft(null);
    setError('');
  };
  const submit = (focus = true): Promise<boolean> => {
    if (pending.current) return pending.current;
    const opened = session.current;
    if (!opened) return Promise.resolve(true);
    if (opened.draft === opened.original) {
      close(focus);
      return Promise.resolve(true);
    }
    const problem = validate?.(opened.draft) ?? '';
    if (problem) {
      setError(problem);
      return Promise.resolve(false);
    }
    if (type === 'number' && Number(opened.draft) === Number(opened.original)) {
      close(focus);
      return Promise.resolve(true);
    }
    setBusy(true);
    const work = async () => {
      try {
        const result = await editor.save(opened.base, edit, opened.draft);
        if (!alive.current || session.current !== opened) return false;
        if (result.kind === 'retry') {
          setError(result.message);
          return false;
        }
        close(focus && result.kind === 'saved');
        return result.kind === 'saved';
      } finally {
        pending.current = null;
        if (alive.current) setBusy(false);
      }
    };
    pending.current = work();
    return pending.current;
  };
  const handlers = useRef({ submit, close });
  handlers.current = { submit, close };
  const start = async () => {
    if (disabled || !(await editor.leave()) || !alive.current) return;
    if (!editable) {
      if (fallback && button.current) fallback(button.current);
      return;
    }
    const base = editor.current();
    if (!base?.access?.canEdit) return;
    const task = base.data.tasks.find(t => t.id === edit.taskId);
    if (!task) return;
    const original =
      edit.field === 'start'
        ? (base.schedule[task.id]?.start ?? '')
        : edit.field === 'milestoneDate'
          ? task.earliestStart
          : edit.field === 'status'
            ? (task.status ?? 'todo')
            : edit.field === 'progress'
              ? String(task.progress ?? 0)
              : String(task[edit.field] ?? '');
    session.current = { base, original, draft: original };
    unregister.current = editor.register({
      taskId: edit.taskId,
      removed: () => {
        const opened = session.current;
        if (!opened || opened.draft === opened.original) close(false);
        else void editor.save(opened.base, edit, opened.draft).then(() => close(false));
      },
      dirty: () => Boolean(session.current && session.current.draft !== session.current.original),
      submit: () => handlers.current.submit(false),
      cancel: () => handlers.current.close(false),
    });
    setError('');
    setDraft(original);
  };
  const change = (value: string) => {
    if (session.current) session.current.draft = value;
    setDraft(value);
    setError('');
  };
  if (draft === null)
    return (
      <button
        ref={button}
        type="button"
        className={`inline-cell ${className}`}
        aria-label={label}
        title={title}
        disabled={disabled}
        onClick={event => {
          event.stopPropagation();
          void start();
        }}
        onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
          if (event.key === 'F2') {
            event.preventDefault();
            void start();
          } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && onNavigate) {
            event.preventDefault();
            onNavigate(event.currentTarget, event.key === 'ArrowUp' ? 'up' : 'down');
          }
        }}
      >
        {display}
      </button>
    );
  const common = {
    ref: field,
    'aria-label': label,
    'aria-invalid': Boolean(error) || undefined,
    'aria-describedby': error ? errorId : undefined,
    value: draft,
    readOnly: busy,
    maxLength,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(event.target.value),
    onKeyDown: (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!pending.current) close();
      } else if (event.key === 'Enter' && !(type === 'textarea' && event.shiftKey) && !event.nativeEvent.isComposing) {
        event.preventDefault();
        void submit();
      }
    },
    onBlur: () => {
      void submit(false);
    },
  };
  return (
    <span className={`inline-cell-editor ${className}`} onClick={event => event.stopPropagation()}>
      {type === 'status' ? (
        <span
          ref={choices}
          className="wbs-status-choices"
          role="group"
          aria-label={`${label.replace(/ 상태 .*/, '')} 상태 선택`}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) void submit(false);
          }}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === 'Escape') {
              event.preventDefault();
              if (!pending.current) close();
            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
              const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
              buttons[(at + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
            }
          }}
        >
          {(['todo', 'doing', 'done'] as const).map(status => (
            <button
              key={status}
              type="button"
              className={`status-${status}`}
              aria-pressed={draft === status}
              aria-disabled={busy}
              onClick={() => {
                if (!busy) {
                  change(status);
                  void submit();
                }
              }}
            >
              {statusLabels[status]}
            </button>
          ))}
        </span>
      ) : type === 'textarea' ? (
        <textarea {...common} rows={3} />
      ) : (
        <input {...common} type={type} min={min} max={max} step={type === 'number' ? 1 : undefined} />
      )}
      {error && (
        <small id={errorId} className="inline-cell-error" role="alert">
          {error}
        </small>
      )}
    </span>
  );
}
