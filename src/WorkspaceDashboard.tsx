import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, CalendarDays, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { api, ApiError } from './api';
import { resetRecoverySession } from './recoveryStorage';
import { today } from './types';
import type { Session } from './session';

import { Dialog } from './Dialog';
import { randomUuid } from './uuid';
type Workspace = { id: string; name: string; requestId: string | null };
type Creation = { requestId: string; name: string; startDate: string };

export default function WorkspaceDashboard({
  user,
  header,
}: {
  user: NonNullable<Session['user']>;
  header: ReactNode;
}) {
  const storageKey = `moa:workspace-request:${user.id}`;
  const [creation, setCreation] = useState<Creation | null>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      return saved &&
        typeof saved.requestId === 'string' &&
        typeof saved.name === 'string' &&
        typeof saved.startDate === 'string'
        ? saved
        : null;
    } catch {
      return null;
    }
  });
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [name, setName] = useState(creation?.name || '');
  const [showForm, setShowForm] = useState(Boolean(creation));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [removal, setRemoval] = useState<Workspace | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const creationRef = useRef(creation);
  const inFlight = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const remember = useCallback(
    (value: Creation | null) => {
      creationRef.current = value;
      setCreation(value);
      try {
        if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
        else sessionStorage.removeItem(storageKey);
      } catch {
        /* Idempotency still works in this page when storage is blocked. */
      }
    },
    [storageKey],
  );
  const finish = useCallback(
    (space: Workspace) => {
      remember(null);
      setName('');
      setShowForm(false);
      setNotice(space.name + ' · 공간을 만들었어요.');
    },
    [remember],
  );
  const reloadWorkspaces = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const spaces = await api<Workspace[]>('/api/workspaces');
      setWorkspaces(spaces);
      const pending = creationRef.current;
      const found = pending && spaces.find(space => space.requestId === pending.requestId);
      if (found) finish(found);
    } catch (e) {
      setError(e instanceof Error ? e.message : '워크스페이스를 불러오지 못했어요.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [finish]);
  // Refresh on return from another tab.
  useEffect(() => {
    void reloadWorkspaces();
    const visible = () => {
      if (document.visibilityState === 'visible') void reloadWorkspaces();
    };
    window.addEventListener('focus', reloadWorkspaces);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('focus', reloadWorkspaces);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [reloadWorkspaces]);
  useEffect(() => {
    if (showForm) nameInput.current?.focus();
  }, [showForm]);
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (inFlight.current || !name.trim()) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const request = creation || { requestId: randomUuid(), name: name.trim(), startDate: today() };
    remember(request);
    try {
      const result = await api<{ workspaceId: string }>('/api/workspaces', 'POST', request);
      remember(null);
      setName('');
      setShowForm(false);
      location.assign(`/workspace/${result.workspaceId}`);
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) {
        // A definite rejection did not create a space. Let the user fix the input.
        remember(null);
        setError(e.message);
        return;
      }
      // Recover this exact request only; other spaces are unrelated to this attempt.
      try {
        const spaces = await api<Workspace[]>('/api/workspaces');
        setWorkspaces(spaces);
        const found = spaces.find(space => space.requestId === request.requestId);
        if (found) {
          finish(found);
          location.assign(`/workspace/${found.id}`);
          return;
        }
      } catch {
        /* Keep the same request ID for a safe retry, including after reload. */
      }
      setError(e instanceof Error ? e.message : '생성 결과를 확인하지 못했어요. 다시 확인해 주세요.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const remove = async (event: FormEvent) => {
    event.preventDefault();
    if (!removal || confirmation !== removal.name || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await api(`/api/workspaces/${encodeURIComponent(removal.id)}`, 'DELETE', {
        name: confirmation,
      });
      setWorkspaces(spaces => spaces?.filter(space => space.id !== removal.id) ?? null);
      setNotice(`${removal.name} · 삭제했어요.`);
      setRemoval(null);
      setConfirmation('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '삭제하지 못했어요.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const formVisible = showForm || workspaces?.length === 0;
  return (
    <div className="product-page">
      {header}
      <main className="dashboard">
        <div className="dashboard-heading">
          <div>
            <h1>내 워크스페이스</h1>
          </div>
          <button
            className="product-button"
            disabled={busy || workspaces === null}
            onClick={() => {
              setShowForm(true);
              nameInput.current?.focus();
            }}
          >
            <Plus size={17} />
            워크스페이스 추가
          </button>
        </div>
        <div className="account-strip">
          <span>설치 소유자</span>
          <button
            className="text-link account-logout"
            disabled={busy}
            onClick={async () => {
              try {
                await api('/api/auth/logout', 'POST');
                resetRecoverySession();
                location.assign('/');
              } catch (e) {
                setError(e instanceof Error ? e.message : '로그아웃하지 못했어요.');
              }
            }}
          >
            로그아웃
          </button>
        </div>
        <div className="workspace-list-heading">
          <h2>나의 워크스페이스{workspaces ? ` · ${workspaces.length}` : ''}</h2>
          <button className="text-link" disabled={busy} onClick={() => void reloadWorkspaces()}>
            <RefreshCw size={14} />
            워크스페이스 다시 불러오기
          </button>
        </div>
        {error && !removal && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="workspace-notice">
            {notice}
          </p>
        )}
        {!workspaces && <p>{error ? '워크스페이스 목록을 불러오지 못했어요.' : '워크스페이스를 불러오고 있어요.'}</p>}
        <div className="dashboard-grid">
          {workspaces?.map(space => (
            <article className="workspace-card" key={space.id} aria-label={space.name}>
              <div className="workspace-card-top">
                <CalendarDays size={25} />
                <button
                  type="button"
                  className="workspace-card-trash"
                  aria-label="워크스페이스 삭제"
                  title="워크스페이스 삭제"
                  disabled={busy}
                  onClick={() => {
                    setRemoval(space);
                    setConfirmation('');
                    setError('');
                  }}
                >
                  <Trash2 size={18} aria-hidden="true" />
                </button>
              </div>
              <h2>{space.name}</h2>
              <a className="product-button secondary" href={`/workspace/${space.id}`}>
                일정표 열기
                <ArrowRight size={17} />
              </a>
            </article>
          ))}
          {formVisible && (
            <section className="workspace-card workspace-create" aria-label="워크스페이스 만들기">
              <h2>{workspaces?.length ? '새 워크스페이스' : '첫 워크스페이스'}</h2>
              <p>공간을 만든 뒤 공유 링크와 편집 비밀번호를 설정할 수 있어요.</p>
              <form onSubmit={create}>
                <label htmlFor="workspace-name">워크스페이스 이름</label>
                <input
                  ref={nameInput}
                  id="workspace-name"
                  required
                  maxLength={80}
                  placeholder="예: A팀 서비스 출시"
                  value={name}
                  disabled={busy || Boolean(creation)}
                  onChange={event => setName(event.target.value)}
                />
                <button className="product-button" disabled={busy || !name.trim()}>
                  <Plus size={17} />
                  {busy ? '확인 중…' : creation ? '생성 결과 다시 확인' : '워크스페이스 만들기'}
                </button>
                {creation && <p>응답을 확인하지 못한 요청이 있어요. 다시 확인해도 같은 공간이 중복 생성되지 않아요.</p>}
                {!creation && Boolean(workspaces?.length) && (
                  <button type="button" className="text-link" disabled={busy} onClick={() => setShowForm(false)}>
                    닫기
                  </button>
                )}
              </form>
            </section>
          )}
        </div>
        <a className="dashboard-demo" href="/demo">
          <span>예시 프로젝트로 기능을 체험해 보세요.</span>
          <span className="text-link">
            체험 공간 열기
            <ArrowRight size={17} />
          </span>
        </a>

        {removal && (
          <Dialog
            title="워크스페이스 삭제"
            onClose={() => {
              if (!busy) setRemoval(null);
            }}
          >
            <form className="form-body" onSubmit={remove}>
              <p>
                이 공간의 일정, 문서, 변경 기록이 영구 삭제되고 모든 공유 링크가 종료돼요. 다른 워크스페이스는 유지돼요.
              </p>
              <label>
                삭제할 공간 이름을 그대로 입력하세요: <strong>{removal.name}</strong>
                <input
                  aria-label="삭제할 공간 이름"
                  value={confirmation}
                  onChange={event => setConfirmation(event.target.value)}
                  autoComplete="off"
                  disabled={busy}
                />
              </label>
              {error && (
                <p role="alert" className="form-error">
                  {error}
                </p>
              )}
              <div className="form-actions">
                <button type="button" className="button" disabled={busy} onClick={() => setRemoval(null)}>
                  돌아가기
                </button>
                <button className="button danger-ghost" disabled={busy || confirmation !== removal.name}>
                  {busy ? '삭제 중…' : '영구 삭제'}
                </button>
              </div>
            </form>
          </Dialog>
        )}
      </main>
    </div>
  );
}
