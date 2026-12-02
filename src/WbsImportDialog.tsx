import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import type { BoardState } from './types';
import type { Commit } from './editing';
import {
  findHeader,
  importFields,
  matchColumns,
  readImportFile,
  type ImportField,
  type ImportMapping,
  type ImportSheet,
} from './wbsImportFile';
import { previewWbsImport, type ImportPreview } from './wbsImport';
import './wbsImport.css';

export default function WbsImportDialog({
  state,
  commit,
  saving,
  close,
}: {
  state: BoardState;
  commit: Commit;
  saving: boolean;
  close: () => void;
}) {
  const [sheets, setSheets] = useState<ImportSheet[]>([]);
  const [selected, setSelected] = useState(0);
  const [header, setHeader] = useState('1');
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [unassigned, setUnassigned] = useState(false);
  const [preview, setPreview] = useState<{ result: ImportPreview; source: BoardState }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [filename, setFilename] = useState('');
  const generation = useRef(0);
  const previewRun = useRef(0);
  const [computing, setComputing] = useState(false);
  const previewElement = useRef<HTMLElement>(null);
  useEffect(() => {
    if (preview) previewElement.current?.scrollIntoView({ block: 'start' });
  }, [preview]);
  useEffect(
    () => () => {
      generation.current++;
      previewRun.current++;
    },
    [],
  );
  useEffect(() => {
    if (!filename) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [filename]);
  const sheet = sheets[selected];
  const stale = preview && preview.source.revision !== state.revision;
  const resetPreview = () => {
    previewRun.current++;
    setComputing(false);
    setPreview(undefined);
    setError('');
  };
  const chooseSheet = (index: number, source = sheets) => {
    setSelected(index);
    const row = findHeader(source[index]?.rows ?? []);
    setHeader(String(row));
    setMapping(matchColumns(source[index]?.rows.find(r => r.row === row)));
    resetPreview();
  };
  return (
    <Dialog
      title="엑셀 WBS 가져오기"
      subtitle="열을 맞추고 계산된 일정을 확인한 뒤 한 번에 반영해요."
      className="wbs-import-dialog"
      onClose={() => {
        if (!saving) close();
      }}
    >
      <div className="form-body wbs-import">
        <label className="field">
          파일 (.xlsx · .csv)
          <input
            type="file"
            accept=".xlsx,.csv"
            disabled={saving}
            onChange={async event => {
              const file = event.target.files?.[0];
              if (!file) return;
              const version = ++generation.current;
              setFilename(file.name);
              setSheets([]);
              resetPreview();
              setLoading(true);
              try {
                const loaded = await readImportFile(file);
                if (version !== generation.current) return;
                setSheets(loaded);
                chooseSheet(0, loaded);
                if (!loaded.length) setError('읽을 수 있는 시트가 없어요.');
              } catch (e) {
                if (version === generation.current) setError(e instanceof Error ? e.message : '파일을 읽지 못했어요.');
              } finally {
                if (version === generation.current) setLoading(false);
              }
            }}
          />
        </label>
        {loading && <p role="status">파일의 시트와 행을 확인하고 있어요…</p>}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {sheet && (
          <>
            <div className="import-settings">
              <label className="field">
                시트
                <select
                  aria-label="시트"
                  value={selected}
                  disabled={saving}
                  onChange={e => chooseSheet(Number(e.target.value))}
                >
                  {sheets.map((s, i) => (
                    <option key={i} value={i}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                머리글 행
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={header}
                  disabled={saving}
                  onChange={e => {
                    setHeader(e.target.value);
                    setMapping(matchColumns(sheet.rows.find(r => r.row === Number(e.target.value))));
                    resetPreview();
                  }}
                />
              </label>
            </div>
            {sheet.error ? (
              <p role="alert" className="form-error">
                {sheet.error}
              </p>
            ) : (
              <>
                <details open={!preview}>
                  <summary>
                    열 맞추기 · 자동 연결 {Object.values(mapping).filter(v => v !== undefined).length}개
                  </summary>
                  <fieldset className="import-columns" disabled={saving}>
                    <legend>열 맞추기 · 업무명은 필수예요</legend>
                    {(Object.keys(importFields) as ImportField[]).map(field => (
                      <label className="field" key={field}>
                        {importFields[field][0]}
                        <select
                          aria-label={`${importFields[field][0]} 열`}
                          value={mapping[field] ?? ''}
                          onChange={e => {
                            setMapping(old => ({
                              ...old,
                              [field]: e.target.value === '' ? undefined : Number(e.target.value),
                            }));
                            resetPreview();
                          }}
                        >
                          <option value="">가져오지 않음</option>
                          {sheet.rows
                            .find(r => r.row === Number(header))
                            ?.cells.map((cell, i) => (
                              <option key={i} value={i}>
                                {i + 1}열 · {cell?.text || '(빈 머리글)'}
                              </option>
                            ))}
                        </select>
                      </label>
                    ))}
                  </fieldset>
                </details>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={unassigned}
                    disabled={saving}
                    onChange={e => {
                      setUnassigned(e.target.checked);
                      resetPreview();
                    }}
                  />
                  없는 이름은 미배정으로
                </label>
                <button
                  className="button"
                  disabled={saving || computing || !/^\d+$/.test(header) || +header < 1}
                  onClick={() => {
                    setError('');
                    setComputing(true);
                    const run = ++previewRun.current,
                      source = state;
                    // A large file blocks the main thread; let the status paint first.
                    requestAnimationFrame(() =>
                      setTimeout(() => {
                        if (run !== previewRun.current) return;
                        try {
                          setPreview({
                            source,
                            result: previewWbsImport(source.data, sheet, +header, mapping, unassigned),
                          });
                        } catch (e) {
                          setError(e instanceof Error ? e.message : '미리보기를 계산하지 못했어요.');
                        } finally {
                          setComputing(false);
                        }
                      }, 0),
                    );
                  }}
                >
                  {preview ? '다시 미리보기' : '가져오기 미리보기'}
                </button>
                {computing && <p role="status">미리보기를 계산하고 있어요. 업무가 많으면 몇 초 걸려요…</p>}
              </>
            )}
          </>
        )}
        {preview && (
          <section ref={previewElement} className="import-preview" aria-label="가져오기 미리보기">
            {stale && (
              <p role="alert" className="form-error">
                일정이 바뀌었어요. 다시 미리본 뒤 반영해 주세요.
              </p>
            )}
            <h3>
              {preview.result.changed
                ? '반영할 변경'
                : preview.result.errors.length
                  ? '파일을 확인해 주세요'
                  : '변경 없음'}
            </h3>
            <p>
              새 카테고리 {preview.result.categories} · 새 업무 {preview.result.tasks} · 새 담당자{' '}
              {preview.result.people} · 빈 칸 채울 업무 {preview.result.filled} ({preview.result.fields}칸)
            </p>
            {!!preview.result.errors.length && (
              <div role="alert" className="form-error">
                <strong>오류 {preview.result.errors.length}개 · 전체 반영을 보류해요</strong>
                <ul>
                  {preview.result.errors.map((e, i) => (
                    <li key={i}>
                      {e.row ? `${e.row}행: ` : ''}
                      {e.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!!preview.result.notices.length && (
              <details open>
                <summary>확인할 안내 {preview.result.notices.length}개</summary>
                <ul>
                  {preview.result.notices.map((e, i) => (
                    <li key={i}>
                      {e.row}행: {e.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="import-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>파일 행</th>
                    <th>업무 경로</th>
                    <th>변경</th>
                    <th className="import-date">계산 시작</th>
                    <th className="import-date">계산 종료</th>
                    <th>근무일</th>
                    <th>파일과 다른 날짜</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.result.rows.map(row => (
                    <tr key={row.row}>
                      <td>{row.row}</td>
                      <td>{row.path}</td>
                      <td>{row.action}</td>
                      <td className="import-date">{row.start || '미배정'}</td>
                      <td className="import-date">{row.end || '미배정'}</td>
                      <td>{row.days ?? '미정'}</td>
                      <td>{row.changes.join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="form-actions">
              <button className="button" disabled={saving} onClick={close}>
                취소
              </button>
              <button
                className="button primary"
                disabled={
                  saving || computing || !preview.result.changed || !!preview.result.errors.length || Boolean(stale)
                }
                onClick={async () => {
                  setError('');
                  const success = await commit(preview.result.board, '엑셀 WBS 가져오기', {
                    expectedRevision: preview.source.revision,
                    base: preview.source.data,
                    onConflict: () => {
                      setPreview(undefined);
                      setError('다른 사람이 일정을 바꿨어요. 다시 미리본 뒤 반영해 주세요.');
                    },
                    onFailure: failure => {
                      if (failure.kind === 'retry') setError(failure.message);
                    },
                  });
                  if (success) close();
                }}
              >
                {saving ? '반영 중…' : '확인한 가져오기 반영'}
              </button>
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}
