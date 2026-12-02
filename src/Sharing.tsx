import { useEffect, useState } from 'react';
import { Check, Copy, Link2, LockKeyhole } from 'lucide-react';
import { api } from './api';
import { Dialog } from './Dialog';
import { EditorPasswordSettings } from './WorkspaceEditing';

export function Sharing({ workspace, close }: { workspace: string; close: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [canShare, setCanShare] = useState(false);
  const [passwordSet, setPasswordSet] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const path = `/api/workspaces/${encodeURIComponent(workspace)}/share`;
  useEffect(() => {
    let active = true;
    api<{ url: string | null; canShare: boolean; editorPasswordSet: boolean }>(path)
      .then(result => {
        if (active) {
          setUrl(result.url);
          setCanShare(result.canShare);
          setPasswordSet(result.editorPasswordSet);
        }
      })
      .catch(e => {
        if (active) setError(e instanceof Error ? e.message : '요청을 처리하지 못했어요. 다시 시도해 주세요.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [path]);
  const change = async (method: 'POST' | 'DELETE') => {
    if (busy) return;
    if (
      url &&
      !confirm(
        method === 'POST'
          ? '새 링크를 만들면 이전 링크와 비밀번호로 허용한 기존 편집 권한이 해제되고 미저장 입력과 초안은 삭제돼요. 계속할까요?'
          : '공유를 종료하면 기존 링크로 볼 수 없고, 비밀번호로 허용한 편집 권한도 해제되고 미저장 입력과 초안은 삭제돼요. 종료할까요?',
      )
    )
      return;
    setBusy(true);
    setError('');
    setCopied(false);
    try {
      const result = await api<{ url?: string }>(path, method);
      setUrl(result.url ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '요청을 처리하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="일정표 공유"
      subtitle="링크로는 누구나 볼 수 있고, 편집 비밀번호를 아는 사람은 로그인 없이 수정할 수 있어요."
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="form-body sharing-form">
        {loading ? (
          <p>공유 설정을 불러오고 있어요.</p>
        ) : url ? (
          <>
            <label>
              공유 링크 · 기본은 읽기 전용
              <input aria-label="공유 링크" readOnly value={url} onFocus={e => e.target.select()} />
            </label>
            <button
              className="button primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                } catch {
                  setError('링크 입력칸을 선택해 직접 복사해 주세요.');
                }
              }}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? '복사했어요' : '링크 복사'}
            </button>
            <div className="share-management">
              <button className="button" disabled={busy || !canShare} onClick={() => void change('POST')}>
                새 링크 발급
              </button>
              <button className="button danger-ghost" disabled={busy} onClick={() => void change('DELETE')}>
                공유 종료
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="account-notice">
              <LockKeyhole size={20} />
              <p>
                아직 공유하지 않은 워크스페이스예요.
                <br />
                링크를 만들어 팀원에게 전달하세요.
              </p>
            </div>
            <button className="button primary" disabled={busy || !canShare} onClick={() => void change('POST')}>
              <Link2 size={16} />
              공유 링크 만들기
            </button>
          </>
        )}
        {!loading && (
          <EditorPasswordSettings
            workspace={workspace}
            configured={passwordSet}
            canManage={canShare}
            busy={busy}
            setBusy={setBusy}
            changed={setPasswordSet}
          />
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
