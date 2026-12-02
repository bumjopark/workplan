import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { DocumentOverview } from './DocumentOverview';
import { DocumentTable } from './DocumentTable';
import { exportDocument } from './documentExport';
import type { StoredDocument } from './projectDocuments';
import { isBaseline } from './baselines';
import { BaselineView } from './BaselineView';
import { exportBaseline } from './baselineExport';
import './project.css';

export default function SharedDocument({ token }: { token: string }) {
  const [attempt, setAttempt] = useState(0);
  const [record, setRecord] = useState<StoredDocument | null>(null);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true,
      loaded = false,
      pending = false;
    const path = `/api/document-shares/${encodeURIComponent(token)}`;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        // Final snapshots never change. Recheck access without retransmitting the document.
        if (loaded) await api(`${path}/access`);
        else {
          const value = await api<StoredDocument>(path);
          if (active) {
            setRecord(value);
            document.title = `${value.data.title} · 공유 문서 · 모아`;
            loaded = true;
          }
        }
        if (active) setError('');
      } catch (e) {
        if (active) {
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
            setRecord(null);
            loaded = false;
          }
          setError(e instanceof Error ? e.message : '공유 문서를 열지 못했어요.');
        }
      } finally {
        pending = false;
      }
    };
    load();
    const interval = setInterval(() => {
      if (!document.hidden) load();
    }, 15000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [token, attempt]);
  useEffect(() => {
    setRecord(null);
    setError('');
  }, [token]);
  return (
    <main className="shared-document">
      <a href="/" className="document-brand">
        모아 · 프로젝트 계획
      </a>
      {error && (
        <div className="document-error">
          <p role="alert">{error}</p>
          <button className="button" onClick={() => setAttempt(value => value + 1)}>
            다시 시도
          </button>{' '}
          <a href="/">처음으로</a>
        </div>
      )}
      {record ? (
        <>
          <div className="project-panel-heading">
            <div>
              <p>{isBaseline(record) ? '공유된 기준선' : '공유된 확정본'} · 읽기 전용</p>
              <h1>{record.data.title}</h1>
              <p>{new Date(record.updatedAt).toLocaleString('ko-KR')}에 보관한 문서</p>
            </div>
            <button
              className="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void (isBaseline(record) ? exportBaseline(record.data) : exportDocument(record))
                  .catch(e => setError(e instanceof Error ? e.message : '다운로드에 실패했어요.'))
                  .finally(() => setBusy(false));
              }}
            >
              엑셀 다운로드
            </button>
          </div>
          {record.data.kind === 'effort' && <p>단위 M/M · 1 M/M = {record.data.hoursPerMonth}시간</p>}
          {isBaseline(record) ? (
            <BaselineView data={record.data} />
          ) : (
            <>
              <DocumentOverview data={record.data} />
              <DocumentTable data={record.data} />
            </>
          )}
          <p className="document-note">{record.data.note}</p>
          <footer className="shared-board-footer">
            모아로 만든 계획서 · <a href="/">모아 홈</a>
          </footer>
        </>
      ) : (
        !error && <p role="status">공유 문서를 불러오고 있어요.</p>
      )}
    </main>
  );
}
