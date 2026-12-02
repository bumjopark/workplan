import { useId, useState, type FormEvent } from 'react';
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import policy from '../shared/auth_contract.json';
import { api } from './api';
import { clearSharedRecovery } from './recoveryStorage';
import type { BoardState } from './types';

export function WorkspaceEditing({
  workspace,
  share,
  access,
  disabled,
  manage,
}: {
  workspace: string;
  share?: string;
  access: BoardState['access'];
  disabled: boolean;
  manage: () => void;
}) {
  const [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const inputId = useId();
  if (!access || workspace === 'demo') return null;
  const change = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError('');
    try {
      await api(
        `/api/workspaces/${encodeURIComponent(workspace)}/editor-session${share ? `?share=${encodeURIComponent(share)}` : ''}`,
        access.editorSession ? 'DELETE' : 'POST',
        access.editorSession ? {} : { password },
      );
      clearSharedRecovery(workspace);
      setPassword('');
      // Drop gestures, undo stacks and in-memory guest drafts at an identity change.
      location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : '편집 권한을 변경하지 못했어요.');
      setBusy(false);
    }
  };
  return (
    <section className="workspace-editing" aria-label="워크스페이스 편집 권한">
      {access.isOwner ? (
        <>
          <span>
            <LockKeyholeOpen size={15} />
            편집 권한 : <strong>소유자</strong>
          </span>
          <button className="button small" disabled={disabled} onClick={manage}>
            편집 비밀번호 설정
          </button>
        </>
      ) : access.editorSession ? (
        <>
          <span>
            <LockKeyholeOpen size={15} />
            편집 권한 : <strong>이 브라우저에서 편집 가능</strong>
          </span>
          <button className="button small" disabled={busy || disabled} onClick={() => void change()}>
            {busy ? '잠그는 중…' : '편집 잠그기'}
          </button>
          <small>30일 유지 · 잠금·권한 해제 시 미저장 입력과 초안은 삭제돼요.</small>
        </>
      ) : access.canUnlock ? (
        <form onSubmit={change}>
          <label htmlFor={inputId}>
            <LockKeyhole size={15} />
            편집 권한 :
          </label>
          <input
            id={inputId}
            aria-label="워크스페이스 편집 비밀번호"
            type="password"
            autoComplete="off"
            placeholder="편집 비밀번호"
            required
            maxLength={policy.maximumPasswordLength}
            readOnly={busy || disabled}
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
          <button className="button small" disabled={busy || disabled || !password}>
            {busy ? '확인 중…' : '편집 시작'}
          </button>
          <small>소유자에게 받은 비밀번호로 편집할 수 있어요.</small>
        </form>
      ) : (
        <span>
          <LockKeyhole size={15} />
          편집 권한 : <strong>보기만 가능</strong>
          <small>편집하려면 소유자에게 편집 공유 설정을 요청해 주세요.</small>
        </span>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function EditorPasswordSettings({
  workspace,
  configured,
  canManage,
  busy,
  setBusy,
  changed,
}: {
  workspace: string;
  configured: boolean;
  canManage: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  changed: (configured: boolean) => void;
}) {
  const [password, setPassword] = useState(''),
    [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const id = useId();
  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    const removing = !event;
    setError('');
    setNotice('');
    if (!removing && password !== confirmation) {
      setError('편집 비밀번호가 서로 달라요. 다시 확인해 주세요.');
      return;
    }
    if (
      configured &&
      !confirm(
        removing
          ? '편집 공유를 끄면 비밀번호로 편집하던 모든 브라우저가 읽기 전용으로 바뀌고 미저장 입력과 초안은 삭제돼요. 계속할까요?'
          : '비밀번호를 바꾸면 기존 편집 권한이 해제되고 미저장 입력과 초안은 삭제돼요. 팀원에게 새 비밀번호를 알려주세요. 변경할까요?',
      )
    )
      return;
    setBusy(true);
    try {
      const result = await api<{ editorPasswordSet: boolean }>(
        `/api/workspaces/${encodeURIComponent(workspace)}/editor-password`,
        removing ? 'DELETE' : 'PUT',
        removing ? {} : { password },
      );
      changed(result.editorPasswordSet);
      setPassword('');
      setConfirmation('');
      setNotice(
        removing
          ? '편집 공유를 껐어요. 링크로 일정은 계속 볼 수 있어요.'
          : '편집 비밀번호를 저장했어요. 편집할 사람에게만 따로 알려주세요.',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : '편집 비밀번호를 저장하지 못했어요.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="editor-password-settings" aria-label="편집 비밀번호 관리">
      <h3>
        함께 편집하기 <span>{configured ? '켜짐' : '꺼짐'}</span>
      </h3>
      <p>
        공유 링크와 편집 비밀번호를 받은 사람은 가입 없이 일정·담당자·휴가를 수정하고 변경을 되돌릴 수 있어요. 링크와
        비밀번호 관리는 소유자만 할 수 있어요.
      </p>
      <form onSubmit={save}>
        <label htmlFor={id}>{configured ? '새 편집 비밀번호' : '편집 비밀번호'}</label>
        <input
          id={id}
          type="password"
          autoComplete="new-password"
          required
          minLength={policy.minimumPasswordLength}
          maxLength={policy.maximumPasswordLength}
          disabled={!canManage}
          readOnly={busy}
          value={password}
          onChange={e => setPassword(e.target.value)}
        />
        <label htmlFor={`${id}-confirm`}>편집 비밀번호 확인</label>
        <input
          id={`${id}-confirm`}
          type="password"
          autoComplete="new-password"
          required
          maxLength={policy.maximumPasswordLength}
          disabled={!canManage}
          readOnly={busy}
          value={confirmation}
          onChange={e => setConfirmation(e.target.value)}
        />
        <small>
          {policy.minimumPasswordLength}~{policy.maximumPasswordLength}자 · 소유자 비밀번호와 다르게 설정해 주세요.
        </small>
        <button className="button primary" disabled={busy || !canManage || !password || !confirmation}>
          {busy ? '처리 중…' : configured ? '편집 비밀번호 변경' : '편집 비밀번호 저장'}
        </button>
      </form>
      {configured && (
        <button className="button danger-ghost" disabled={busy} onClick={() => void save()}>
          편집 공유 끄기
        </button>
      )}
      <p className="editor-password-note">
        비밀번호 변경·편집 공유 끄기·새 링크 발급·공유 종료 시 기존 편집 권한이 해제되고 미저장 입력과 초안도 삭제돼요.
        같은 비밀번호를 쓰므로 편집한 개인의 신원은 구분하지 않아요.
      </p>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
