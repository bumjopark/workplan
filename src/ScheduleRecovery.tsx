import { useEffect, useState } from 'react';
import { api, scheduleUrl } from './api';
import { saveBoardBackup } from './download';
import { toggled, type BoardState } from './types';
import { WorkspaceEditing } from './WorkspaceEditing';

export function ScheduleRecovery({
  state,
  workspace,
  share,
  refresh,
  manage,
}: {
  state: BoardState;
  workspace: string;
  share?: string;
  refresh: () => void;
  manage: () => void;
}) {
  const [selected, setSelected] = useState(new Set<string>());
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setSelected(new Set());
  }, [state.revision]);
  const reduce = async () => {
    if (busy || !selected.size) return;
    setBusy(true);
    setError('');
    const removed = new Set([
      ...selected,
      ...state.data.tasks.filter(t => selected.has(t.id)).flatMap(t => t.allocations?.map(a => a.id) ?? []),
    ]);
    const data = {
      ...state.data,
      tasks: state.data.tasks.filter(t => !selected.has(t.id)),
      ...(state.data.plan ? { plan: state.data.plan.filter(p => !removed.has(p.taskId)) } : {}),
    };
    try {
      await api(scheduleUrl('/api/state', workspace, share), 'PUT', {
        revision: state.revision,
        data,
        description: `계산 복구: 선택한 ${selected.size}개 업무 제외`,
      });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했어요.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <WorkspaceEditing workspace={workspace} share={share} access={state.access} disabled={busy} manage={manage} />
      <main className="account-page">
        <section className="account-card">
          <h1>{state.data.name}</h1>
          <h2>일정 계산을 잠시 멈췄어요</h2>
          <p role="alert">{state.scheduleWarning}</p>
          <p>
            저장된 원본은 그대로 보존돼 있어요. 날짜를 잘못 표시하지 않도록 차트는 숨겼어요. 먼저 JSON 백업을
            내려받으세요.
          </p>
          <button className="button primary" onClick={() => saveBoardBackup(state.data)}>
            일정 원본 JSON 백업
          </button>
          {state.access?.canEdit && (
            <p>
              불필요한 업무를 선택해 제외하면 한도 안에서 일정을 다시 계산할 수 있어요. 제외한 업무의 내용·배정도
              삭제되므로 백업을 먼저 보관하세요.
            </p>
          )}
          {state.access?.canEdit && (
            <button
              className="button"
              disabled={busy}
              onClick={() =>
                setSelected(
                  selected.size === state.data.tasks.length ? new Set() : new Set(state.data.tasks.map(t => t.id)),
                )
              }
            >
              {selected.size === state.data.tasks.length ? '전체 선택 해제' : '업무 전체 선택'}
            </button>
          )}
          <div className="schedule-recovery-tasks" aria-label="저장된 업무 목록">
            {state.data.tasks.map(task => (
              <label key={task.id}>
                {state.access?.canEdit && (
                  <input
                    type="checkbox"
                    checked={selected.has(task.id)}
                    disabled={busy}
                    onChange={() => setSelected(old => toggled(old, task.id))}
                  />
                )}
                <span>
                  {task.title} · {task.duration ?? '미정'}일 ·{' '}
                  {task.assigneeIds.map(id => state.data.people.find(p => p.id === id)?.name ?? id).join(', ') ||
                    '미배정'}
                </span>
              </label>
            ))}
          </div>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <div className="schedule-recovery-actions">
            {state.access?.canEdit && (
              <button className="button danger-ghost" disabled={busy || !selected.size} onClick={() => void reduce()}>
                {busy ? '계산 확인 중…' : `선택한 ${selected.size}개 업무를 제외하고 저장`}
              </button>
            )}
            <button className="button" disabled={busy} onClick={refresh}>
              다시 불러오기
            </button>
            <a href="/app">내 공간으로</a>
          </div>
        </section>
      </main>
    </>
  );
}
