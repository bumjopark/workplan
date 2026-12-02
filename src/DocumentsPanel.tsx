import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Dialog } from './Dialog';
import { DocumentTable } from './DocumentTable';
import { DocumentOverview } from './DocumentOverview';
import { exportDocument } from './documentExport';
import {
  applyWbsRows,
  currentSource,
  sameSource,
  type DocumentData,
  type DocumentSummary,
  type ProjectDocument,
  type SourceRow,
} from './projectDocuments';
import { calculateSchedule } from './scheduling';
import { equal, type Commit } from './editing';
import { uid, type Board, type BoardState } from './types';

type Difference = {
  id: string;
  rowId: string;
  label: string;
  field: keyof SourceRow | `month:${string}`;
  before: string;
  current: string;
  value: string | number;
};
type Props = {
  workspace: string;
  kind: DocumentData['kind'];
  state: BoardState;
  canEdit: boolean;
  commit: Commit;
  busyChanged: (busy: boolean) => void;
};
export function DocumentsPanel({ workspace, kind, state, canEdit, commit, busyChanged }: Props) {
  const base = `/api/workspaces/${encodeURIComponent(workspace)}/documents`;
  const [list, setList] = useState<DocumentSummary[]>([]);
  const [record, setRecord] = useState<ProjectDocument | null>(null);
  const data = record?.data ?? null;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [comparison, setComparison] = useState<{ fields: Difference[]; missing: string[] } | null>(null);
  const [includeDates, setIncludeDates] = useState(false);
  const [preview, setPreview] = useState<{ board: Board; revision: number; lines: string[] } | null>(null);
  const finalizeId = useRef<string | null>(null);
  const running = useRef(false);
  useEffect(() => {
    busyChanged(busy || Boolean(preview || comparison));
    return () => busyChanged(false);
  }, [busy, preview, comparison, busyChanged]);
  const refresh = async () => {
    setList(await api<DocumentSummary[]>(base));
    setLoaded(true);
  };
  const refreshAfterChange = async (saved?: ProjectDocument, deletedId?: string) => {
    setList(previous =>
      saved
        ? [
            {
              id: saved.id,
              revision: saved.revision,
              status: saved.status,
              updatedAt: saved.updatedAt,
              title: saved.data.title,
              kind: saved.data.kind,
            },
            ...previous.filter(row => row.id !== saved.id),
          ]
        : previous.filter(row => row.id !== deletedId),
    );
    try {
      await refresh();
    } catch {
      setError('문서 변경은 반영됐지만 목록을 새로 불러오지 못했어요. 연결이 돌아오면 ‘목록 새로고침’을 눌러 주세요.');
    }
  };
  useEffect(() => {
    let active = true;
    api<DocumentSummary[]>(base)
      .then(rows => {
        if (active) {
          setList(rows);
          setLoaded(true);
        }
      })
      .catch(e => {
        if (active) setError(e instanceof Error ? e.message : '문서를 불러오지 못했어요.');
      });
    return () => {
      active = false;
    };
  }, [base, kind]);
  const accept = (next: ProjectDocument) => {
    setRecord(next);
    setSelected([]);
    finalizeId.current = null;
  };
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : '문서 작업을 처리하지 못했어요.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const compare = () => {
    if (!data) return;
    const differences: Difference[] = [],
      missing: string[] = [];
    for (const row of data.rows) {
      const linked =
        data.kind === 'wbs'
          ? row.taskIds.length > 0 || state.data.tasks.some(t => t.id === row.targetId)
          : Boolean(row.personId);
      if (!linked) continue;
      const current = currentSource(data, row, state);
      if (!current) {
        missing.push(row.title);
        continue;
      }
      const keys = data.kind === 'wbs' ? (['title', 'role', 'start', 'end'] as const) : [];
      for (const key of keys)
        if (row[key] !== current[key])
          differences.push({
            id: `${row.id}:${key}`,
            rowId: row.id,
            label: `${row.title} · ${{ title: '이름', role: '담당 역할', start: '시작', end: '종료' }[key]}`,
            field: key,
            before: row[key] || '미정',
            current: current[key] || '미정',
            value: current[key],
          });
      for (const month of data.kind === 'effort' ? data.months : [])
        if (row.values[month] !== current.values[month])
          differences.push({
            id: `${row.id}:${month}`,
            rowId: row.id,
            label: `${row.title} · ${month}`,
            field: `month:${month}`,
            before: row.values[month] === undefined ? '미정' : `${(row.values[month] / 1000).toFixed(3)} M/M`,
            current: `${((current.values[month] ?? 0) / 1000).toFixed(3)} M/M`,
            value: current.values[month] ?? 0,
          });
    }
    setComparison({ fields: differences, missing });
  };
  const prepareImport = () => {
    if (!data || !selected.length) return;
    const groups = new Set(data.rows.map(row => row.parentId));
    if (!data.rows.some(row => selected.includes(row.id) && !groups.has(row.id))) {
      throw new Error('상위 묶음은 운영 업무로 가져오지 않아요. 반영할 하위 업무를 선택해 주세요.');
    }
    const board = applyWbsRows(state.data, data, selected, includeDates),
      after = calculateSchedule(board);
    const lines = board.tasks.flatMap(task => {
      const before = state.data.tasks.find(t => t.id === task.id),
        old = state.schedule[task.id],
        next = after[task.id];
      if (equal(before, task) && equal(old, next)) return [];
      return [
        `${task.title}: ${before ? (old ? `${old.start} ~ ${old.end}` : '미배정') : '새 업무'} → ${next ? `${next.start} ~ ${next.end}` : '미배정'}${before?.notes !== task.notes ? ' · 메모 변경' : ''}`,
      ];
    });
    setPreview({ board, revision: state.revision, lines });
  };
  let changedSources = 0;
  if (data?.sourceRevision && data.sourceRevision !== state.revision) {
    for (const row of data.rows)
      if (row.source) {
        try {
          if (!sameSource(row.source, currentSource(data, row, state))) changedSources++;
        } catch {
          changedSources++;
        }
      }
  }
  const visibleList = list.filter(d => d.kind === kind);

  return (
    <section className="documents-panel" aria-label={kind === 'wbs' ? 'WBS 문서' : '공수계획 문서'}>
      <div className="project-panel-heading">
        <div>
          <h2>{kind === 'wbs' ? '이전 WBS 문서' : '이전 공수 문서'}</h2>
          <p>이전 문서는 읽기 전용이에요. 제출 시점의 자료는 WBS 탭의 기준선에 보관하세요.</p>
        </div>
        <button className="button" disabled={busy} onClick={() => void run(refresh)}>
          목록 새로고침
        </button>
      </div>
      {error && (
        <p role="alert" className="document-error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="document-message">
          {message}
        </p>
      )}
      <div className="document-layout">
        <aside className="document-list" aria-label="문서 목록">
          {visibleList.map(item => (
            <button
              key={item.id}
              disabled={busy}
              className={record?.id === item.id ? 'selected' : ''}
              onClick={() => void run(async () => accept(await api<ProjectDocument>(`${base}/${item.id}`)))}
            >
              <strong>{item.title}</strong>
              <span>
                {item.status === 'final' ? '확정본' : '초안'} · {new Date(item.updatedAt).toLocaleString('ko-KR')}
              </span>
            </button>
          ))}
        </aside>
        <div className="document-editor">
          {record && data ? (
            <>
              <div className="document-title">
                <h3>{data.title}</h3>
                <span className="document-badge">{record.status === 'final' ? '확정본' : '초안'} · 읽기 전용</span>
              </div>
              <div className="document-actions">
                {canEdit && record.status === 'draft' && (
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const id = finalizeId.current ?? uid();
                        finalizeId.current = id;
                        const saved = await api<ProjectDocument>(`${base}/${record.id}/finalize`, 'POST', {
                          revision: record.revision,
                          id,
                        });
                        accept(saved);
                        await refreshAfterChange(saved);
                        setMessage('같은 내용의 확정본을 보관했어요. 원래 초안은 그대로예요.');
                      })
                    }
                  >
                    확정본 저장
                  </button>
                )}
                <button className="button" disabled={busy} onClick={() => void run(() => exportDocument(record))}>
                  엑셀 다운로드
                </button>
                <button className="button" disabled={busy} onClick={() => void run(async () => compare())}>
                  현재 운영 자료와 비교
                </button>
                {record.status === 'final' &&
                  (record.shareUrl ? (
                    <>
                      <a className="button" target="_blank" rel="noreferrer" href={record.shareUrl}>
                        공유 문서 열기
                      </a>
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            accept(
                              await api<ProjectDocument>(`${base}/${record.id}/share`, 'DELETE', {
                                revision: record.revision,
                              }),
                            );
                            setMessage('공유 링크를 폐기했어요.');
                          })
                        }
                      >
                        공유 폐기
                      </button>
                    </>
                  ) : (
                    canEdit && (
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () =>
                            accept(
                              await api<ProjectDocument>(`${base}/${record.id}/share`, 'POST', {
                                revision: record.revision,
                              }),
                            ),
                          )
                        }
                      >
                        확정본 공유 링크 만들기
                      </button>
                    )
                  ))}
                {canEdit && (
                  <button
                    className="button danger"
                    disabled={busy}
                    onClick={() => {
                      if (!confirm('이 문서와 공유 링크를 삭제할까요? 운영 일정과 다른 문서는 유지됩니다.')) return;
                      void run(async () => {
                        await api(`${base}/${record.id}`, 'DELETE', { revision: record.revision });
                        setRecord(null);
                        await refreshAfterChange(undefined, record.id);
                        setMessage('문서를 삭제했어요. 운영 일정과 다른 문서는 그대로예요.');
                      });
                    }}
                  >
                    문서 삭제
                  </button>
                )}
              </div>
              {record.shareUrl && (
                <label className="document-share-url">
                  확정본 공유 주소
                  <input readOnly value={location.origin + record.shareUrl} onFocus={e => e.target.select()} />
                </label>
              )}
              {data.sourceRevision && (
                <p className="document-source-note">
                  {data.sourceDate} 운영 일정에서 생성 · 참고 기준 {data.sourceRevision}번째 저장
                  {changedSources > 0 && ` · 관련 원본 ${changedSources}개 항목에 변경이 있어요. 문서 값은 유지됩니다.`}
                </p>
              )}
              <DocumentOverview data={data} />
              {kind === 'effort' && (
                <p className="document-period">
                  {data.months[0]} ~ {data.months.at(-1)} · 1 M/M = {data.hoursPerMonth}시간
                </p>
              )}
              <DocumentTable
                key={record.id}
                data={data}
                disabled={busy}
                selected={selected}
                select={
                  kind === 'wbs' && canEdit
                    ? id => setSelected(old => (old.includes(id) ? old.filter(v => v !== id) : [...old, id]))
                    : undefined
                }
              />
              <div className="document-note">
                <strong>문서 설명</strong>
                <p>{data.note || '—'}</p>
              </div>
              {kind === 'wbs' && canEdit && (
                <div className="document-import-tools">
                  <p>선택한 하위 업무만 운영 일정으로 가져옵니다. 상위 묶음과 여러 업무를 합친 행은 제외해 주세요.</p>
                  <label>
                    <input
                      type="checkbox"
                      checked={includeDates}
                      disabled={busy}
                      onChange={e => setIncludeDates(e.target.checked)}
                    />
                    목표 시작일과 근무일도 배정에 반영
                  </label>
                  <small>
                    기존 배정의 담당자는 유지해요. 목표 종료일은 참고용이며 운영 종료일은 담당자·근무일·휴무로
                    계산합니다. 담당자나 근무일이 없는 새 업무는 미배정으로 추가돼요.
                  </small>
                  <button
                    className="button"
                    disabled={busy || !selected.length}
                    onClick={() => void run(async () => prepareImport())}
                  >
                    운영 일정 반영 미리보기
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="document-empty">
              {!loaded ? (
                <p>문서 목록을 불러오고 있어요.</p>
              ) : visibleList.length ? (
                <p>조회할 이전 문서를 선택하세요.</p>
              ) : (
                <p>예전에 만든 문서가 없어요. 제출 시점의 자료는 WBS 탭의 기준선에 보관하세요.</p>
              )}
            </div>
          )}
        </div>
      </div>
      {comparison && (
        <Dialog
          title="문서와 현재 운영 자료 비교"
          subtitle="이전 문서의 값은 그대로 유지됩니다."
          onClose={() => setComparison(null)}
        >
          <div className="form-body">
            {comparison.missing.length > 0 && (
              <p>현재 운영 자료에 없는 항목: {comparison.missing.join(', ')}. 문서의 내용은 유지돼요.</p>
            )}
            {!comparison.fields.length && <p>비교 가능한 값에 차이가 없어요.</p>}
            <div className="document-comparison">
              {comparison.fields.map(field => (
                <div key={field.id}>
                  <strong>{field.label}</strong>
                  <p>문서: {field.before}</p>
                  <p>현재 운영: {field.current}</p>
                </div>
              ))}
            </div>
          </div>
        </Dialog>
      )}
      {preview && (
        <Dialog
          title="운영 일정에 반영할 내용"
          subtitle="문서의 확정본과 다른 문서는 변경되지 않아요."
          onClose={() => {
            if (!busy) setPreview(null);
          }}
        >
          <div className="form-body">
            <p>{preview.lines.length}개 업무의 변경을 확인해 주세요.</p>
            <ul>
              {preview.lines.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            <button
              className="button primary"
              disabled={busy || !preview.lines.length}
              onClick={() =>
                void run(async () => {
                  const ok = await commit(preview.board, 'WBS의 선택 업무 반영', {
                    expectedRevision: preview.revision,
                    restore: true,
                  });
                  if (ok) {
                    setPreview(null);
                    setMessage('선택한 내용을 운영 일정에 반영했어요. 문서는 그대로 유지됩니다.');
                  } else
                    setError('운영 일정 반영을 완료하지 못했어요. 최신 일정을 확인하고 미리보기를 다시 만들어 주세요.');
                })
              }
            >
              확인한 변경 반영
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
