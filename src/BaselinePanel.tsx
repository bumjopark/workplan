import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { api } from './api';
import { uid, type BoardState } from './types';
import type { DocumentSummary, StoredDocument } from './projectDocuments';
import {
  captureBaseline,
  baselineTitle,
  checkBaselineRequest,
  checkDemoDocuments,
  compareBaseline,
  isBaseline,
  type BaselineDocument,
} from './baselines';
import { BaselineView } from './BaselineView';
import { exportBaseline } from './baselineExport';

export function BaselinePanel({
  workspace,
  state,
  canEdit,
  demoStore,
  busyChanged,
  prepare,
}: {
  workspace: string;
  state: BoardState;
  canEdit: boolean;
  demoStore: MutableRefObject<StoredDocument[]>;
  busyChanged: (busy: boolean) => void;
  prepare: () => Promise<BoardState>;
}) {
  const demo = workspace === 'demo',
    base = `/api/workspaces/${encodeURIComponent(workspace)}/documents`;
  const [list, setList] = useState<DocumentSummary[]>([]),
    [record, setRecord] = useState<BaselineDocument | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [compare, setCompare] = useState(false),
    [exporting, setExporting] = useState(false);
  const pending = useRef<{ id: string; data: BaselineDocument['data'] } | null>(null);
  const alive = useRef(true),
    reading = useRef(0),
    listing = useRef(0),
    writing = useRef(false);
  const dirty = name !== '';
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      reading.current++;
      listing.current++;
    };
  }, []);
  useEffect(() => {
    busyChanged(dirty || busy);
    return () => busyChanged(false);
  }, [dirty, busy, busyChanged]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const refresh = async () => {
    const version = ++listing.current;
    let values: DocumentSummary[];
    try {
      values = demo
        ? demoStore.current.map(row => ({
            id: row.id,
            revision: row.revision,
            status: row.status,
            title: row.data.title,
            kind: row.data.kind,
            updatedAt: row.updatedAt,
          }))
        : await api(base);
    } catch (error) {
      if (alive.current && version === listing.current) throw error;
      return;
    }
    if (alive.current && version === listing.current) setList(values.filter(row => row.kind === 'baseline'));
  };
  useEffect(() => {
    void refresh().catch(e => {
      if (alive.current) setError(e instanceof Error ? e.message : '기준선을 불러오지 못했어요.');
    });
  }, [base]);
  const select = async (id: string) => {
    const version = ++reading.current;
    setSelectedId(id);
    setRecord(null);
    setError('');
    setCompare(false);
    if (!id) {
      setRecord(null);
      return;
    }
    try {
      const next = demo
        ? demoStore.current.filter(isBaseline).find(row => row.id === id)!
        : await api<BaselineDocument>(`${base}/${id}`);
      if (alive.current && version === reading.current) setRecord(next);
    } catch (e) {
      if (alive.current && version === reading.current)
        setError(e instanceof Error ? e.message : '기준선을 열지 못했어요.');
    }
  };
  const run = async (action: () => Promise<void>) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : '기준선 요청을 처리하지 못했어요.');
    } finally {
      writing.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const save = async () => {
    const title = baselineTitle(name);
    if (!pending.current || pending.current.data.title !== title) {
      const frame = await prepare();
      if (!alive.current) return;
      pending.current = { id: uid(), data: captureBaseline(frame, title) };
    }
    const body = pending.current;
    try {
      checkBaselineRequest(body.id, body.data);
      if (demo) checkDemoDocuments(demoStore.current, body.data);
    } catch (error) {
      // Nothing was sent: a retry must capture the board after the user reduces it.
      // Once sent, keep the snapshot for response-lost retries instead.
      pending.current = null;
      throw error;
    }
    const saved: BaselineDocument = demo
      ? {
          id: body.id,
          revision: 1,
          status: 'final',
          data: structuredClone(body.data),
          updatedAt: body.data.capturedAt,
          shareUrl: null,
        }
      : await api(base, 'POST', body);
    if (demo) demoStore.current = [saved, ...demoStore.current];
    if (!alive.current) return;
    reading.current++;
    listing.current++;
    pending.current = null;
    setName('');
    setSelectedId(saved.id);
    setRecord(saved);
    setCompare(false);
    setList(old => [
      {
        id: saved.id,
        revision: saved.revision,
        status: saved.status,
        title: saved.data.title,
        kind: 'baseline',
        updatedAt: saved.updatedAt,
      },
      ...old.filter(row => row.id !== saved.id),
    ]);
    setMessage('기준선을 저장했어요. 이 내용은 이후 일정 변경과 관계없이 그대로 보관돼요.');
  };
  const comparison = useMemo(() => {
    if (!record || !compare) return undefined;
    return compareBaseline(
      record.data,
      captureBaseline(state, '현재 일정'),
      state.data.holidays.map(day => day.date),
    );
  }, [record, compare, state.data, state.schedule, state.revision]);
  return (
    <section className="baseline-panel" aria-label="기준선 관리">
      <p>제출·협의 시점의 업무와 배정을 이름을 붙여 보관하세요.</p>
      {canEdit && (
        <form
          className="document-source-tools"
          onSubmit={event => {
            event.preventDefault();
            void run(save);
          }}
        >
          <label>
            기준선 이름
            <input
              required
              maxLength={160}
              value={name}
              readOnly={busy}
              onChange={event => {
                setName(event.target.value);
                if (pending.current?.data.title !== event.target.value.trim()) pending.current = null;
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && !busy) {
                  setName('');
                  pending.current = null;
                  setError('');
                }
              }}
            />
          </label>
          <button type="submit" className="button primary" disabled={busy}>
            기준선 저장
          </button>
          {dirty && (
            <button
              className="button"
              type="button"
              disabled={busy}
              onClick={() => {
                setName('');
                pending.current = null;
                setError('');
              }}
            >
              이름 입력 취소
            </button>
          )}
        </form>
      )}
      {error && (
        <p className="document-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="document-message" role="status">
          {message}
        </p>
      )}
      <div className="document-source-tools">
        <label>
          저장한 기준선
          <select
            aria-label="저장한 기준선"
            value={selectedId}
            onChange={event => {
              void select(event.target.value);
            }}
          >
            <option value="">기준선 선택</option>
            {list.map(row => (
              <option value={row.id} key={row.id}>
                {row.title}
              </option>
            ))}
          </select>
        </label>
        <button className="button" onClick={() => void run(refresh)}>
          기준선 목록 새로고침
        </button>
        {selectedId && !record && (
          <button className="button" onClick={() => void select(selectedId)}>
            기준선 다시 열기
          </button>
        )}
      </div>
      {!list.length && <p>아직 저장한 기준선이 없어요.</p>}
      {record && (
        <>
          <h2>{record.data.title}</h2>
          <p>
            {new Date(record.data.capturedAt).toLocaleString('ko-KR')} · 일정 버전 {record.data.sourceRevision} · 읽기
            전용
          </p>
          <div className="document-source-tools">
            <label className="baseline-compare-toggle">
              <input type="checkbox" checked={compare} onChange={event => setCompare(event.target.checked)} />
              현재 일정과 비교
            </label>
            <button
              className="button"
              disabled={exporting}
              onClick={() => {
                setExporting(true);
                void exportBaseline(record.data, comparison)
                  .catch(e => setError(e instanceof Error ? e.message : '엑셀을 만들지 못했어요.'))
                  .finally(() => {
                    if (alive.current) setExporting(false);
                  });
              }}
            >
              기준선 엑셀 다운로드
            </button>
            {!demo && (
              <>
                {record.shareUrl ? (
                  <>
                    <label>
                      기준선 공유 링크
                      <input readOnly value={new URL(record.shareUrl, location.origin).href} />
                    </label>
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const saved = await api<BaselineDocument>(`${base}/${record.id}/share`, 'DELETE', {
                            revision: record.revision,
                          });
                          setRecord(old => (old?.id === saved.id ? saved : old));
                        })
                      }
                    >
                      기준선 공유 끊기
                    </button>
                  </>
                ) : (
                  canEdit && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const saved = await api<BaselineDocument>(`${base}/${record.id}/share`, 'POST', {
                            revision: record.revision,
                          });
                          setRecord(old => (old?.id === saved.id ? saved : old));
                        })
                      }
                    >
                      기준선 공유 링크 만들기
                    </button>
                  )
                )}
              </>
            )}
            {canEdit && (
              <button
                className="button danger"
                disabled={busy}
                onClick={() => {
                  if (!confirm(`‘${record.data.title}’ 기준선을 삭제할까요? 공유 링크도 종료됩니다.`)) return;
                  void run(async () => {
                    if (!demo) await api(`${base}/${record.id}`, 'DELETE', { revision: record.revision });
                    else demoStore.current = demoStore.current.filter(row => row.id !== record.id);
                    listing.current++;
                    reading.current++;
                    setList(old => old.filter(row => row.id !== record.id));
                    setSelectedId(old => (old === record.id ? '' : old));
                    setRecord(old => (old?.id === record.id ? null : old));
                    setMessage('기준선을 삭제했어요.');
                  });
                }}
              >
                기준선 삭제
              </button>
            )}
          </div>
          <BaselineView key={record.id} data={record.data} comparison={comparison} />
        </>
      )}
    </section>
  );
}
