import { useState } from 'react';
import { Dialog } from './Dialog';
import { toggled } from './types';
import { effortTotals, formatMM, validMilliMM, outline, type DocumentData } from './projectDocuments';

export function DocumentTable({
  data,
  disabled = false,
  select,
  selected = [],
}: {
  data: DocumentData;
  disabled?: boolean;
  select?: (id: string) => void;
  selected?: string[];
}) {
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [showDates, setShowDates] = useState(false);
  const detail = data.rows.find(r => r.id === detailId);
  const parents = new Map(data.rows.map(r => [r.id, r.parentId]));
  const groups = new Set(data.rows.map(r => r.parentId).filter((id): id is string => Boolean(id)));
  const hidden = (id: string) => {
    let parent = parents.get(id);
    while (parent) {
      if (collapsed.has(parent)) return true;
      parent = parents.get(parent);
    }
    return false;
  };
  const rows =
    data.kind === 'wbs'
      ? outline(data.rows)
      : data.rows.map((row, index) => ({ row, depth: 0, number: String(index + 1) }));
  const total = effortTotals(data);
  // Saving must disable controls without removing columns or shrinking the table.
  return (
    <fieldset className="document-table-fieldset" disabled={disabled} aria-busy={disabled}>
      {data.kind === 'wbs' && (
        <div className="document-table-tools">
          <button className="button" onClick={() => setCollapsed(new Set())}>
            모두 펼치기
          </button>
          <button className="button" onClick={() => setCollapsed(new Set(groups))}>
            상위 항목만 보기
          </button>
          <label>
            <input type="checkbox" checked={showDates} onChange={e => setShowDates(e.target.checked)} />
            목표 일정 열 표시
          </label>
          <span>번호는 표시 순서 · 날짜는 참고 계획</span>
        </div>
      )}
      <p className="document-scroll-hint">표 안을 좌우로 밀어 나머지 열을 확인하세요. 항목 이름은 고정돼요.</p>
      <div
        className="document-table-scroll"
        tabIndex={0}
        role="region"
        aria-label={data.kind === 'wbs' ? 'WBS 표 스크롤' : '월별 공수 표 스크롤'}
      >
        <table className={`document-table ${data.kind}-table ${select ? 'with-selection' : ''}`}>
          <caption className="visually-hidden">
            {data.title} ·{' '}
            {data.kind === 'wbs'
              ? '범위와 산출물의 계층 구조'
              : '월별 계획 공수, 단위 M/M. 빈칸은 미정이며 합계에서 제외합니다.'}
          </caption>
          <thead>
            <tr>
              {select && (
                <th scope="col" className="document-select-cell">
                  선택
                </th>
              )}
              <th scope="col" className="document-name-cell">
                {data.kind === 'wbs' ? 'WBS · 업무 / 산출물' : '항목 / 인력'}
              </th>
              <th scope="col" className="document-role-cell">
                {data.kind === 'wbs' ? '참여자 / 역할' : '담당 역할'}
              </th>
              {data.kind === 'wbs' ? (
                <>
                  {showDates && (
                    <>
                      <th scope="col">목표 시작</th>
                      <th scope="col">목표 종료</th>
                      <th scope="col">
                        예정 작업일<small>공수·인일 아님</small>
                      </th>
                    </>
                  )}
                  <th scope="col">산출물 · 완료 기준</th>
                </>
              ) : (
                <>
                  {data.months.map(month => (
                    <th scope="col" key={month} className="document-number-cell">
                      {month}
                      <small>M/M</small>
                    </th>
                  ))}
                  <th scope="col" className="document-number-cell">
                    합계<small>M/M</small>
                  </th>
                  <th scope="col" className="document-notes-cell">
                    산정 근거 / 메모
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows
              .filter(({ row }) => !hidden(row.id))
              .map(({ row, depth, number }) => {
                const group = groups.has(row.id);
                const missing = data.months.filter(month => row.values[month] === undefined).length;
                const invalid = data.months.some(
                  month => row.values[month] !== undefined && !validMilliMM(row.values[month]),
                );
                return (
                  <tr key={row.id} data-document-row={row.id} className={group ? 'document-group-row' : ''}>
                    {select && (
                      <td className="document-select-cell">
                        <input
                          type="checkbox"
                          aria-label={`${row.title} 선택`}
                          checked={selected.includes(row.id)}
                          onPointerDown={event => {
                            if (event.button !== 0) return;
                            event.preventDefault();
                            // WebKit can scroll an outer panel even with preventScroll.
                            // Preserve every ancestor so the checkbox stays under the
                            // pointer through click, while keeping Space/Tab focus.
                            const positions: [HTMLElement, number, number][] = [];
                            for (let node = event.currentTarget.parentElement; node; node = node.parentElement)
                              positions.push([node, node.scrollLeft, node.scrollTop]);
                            event.currentTarget.focus({ preventScroll: true });
                            for (const [node, left, top] of positions) {
                              node.scrollLeft = left;
                              node.scrollTop = top;
                            }
                          }}
                          onChange={() => select(row.id)}
                        />
                      </td>
                    )}
                    <th
                      scope="row"
                      className="document-name-cell"
                      style={{ paddingLeft: `calc(12px + ${Math.min(depth, 6)} * var(--document-indent, 16px))` }}
                    >
                      {data.kind === 'wbs' && (
                        <span className="outline-number">
                          {group && (
                            <button
                              type="button"
                              className="outline-toggle"
                              aria-label={`${row.title} ${collapsed.has(row.id) ? '펼치기' : '접기'}`}
                              aria-expanded={!collapsed.has(row.id)}
                              onClick={() => setCollapsed(old => toggled(old, row.id))}
                            >
                              {collapsed.has(row.id) ? '▸' : '▾'}
                            </button>
                          )}
                          {number}
                          {group && <span className="outline-kind">상위 묶음</span>}
                        </span>
                      )}
                      <span className="document-name">{row.title}</span>
                      {data.kind === 'effort' && (
                        <button
                          className="button effort-row-detail"
                          aria-label={`${row.title} 역할과 메모`}
                          onClick={() => setDetailId(row.id)}
                        >
                          역할 · 메모
                        </button>
                      )}
                    </th>
                    <td className="document-role-cell">
                      {row.role || '—'}
                      {data.kind === 'wbs' && <small className="document-owner">책임: {row.owner || '미정'}</small>}
                    </td>
                    {data.kind === 'wbs' ? (
                      <>
                        {showDates && (
                          <>
                            <td>{row.start || '—'}</td>
                            <td>{row.end || '—'}</td>
                            <td>{row.days ?? '미정'}</td>
                          </>
                        )}
                        <td className="document-definition">
                          <span>{row.deliverable || '산출물 미작성'}</span>
                          <small>{row.acceptance ? '완료 기준 작성됨' : '완료 기준 미작성'}</small>
                          <button
                            className="button"
                            aria-label={`${row.title} 범위와 완료 기준`}
                            onClick={() => setDetailId(row.id)}
                          >
                            {'상세 보기'}
                          </button>
                        </td>
                      </>
                    ) : (
                      <>
                        {data.months.map(month => (
                          <td key={month} className="document-number-cell">
                            {row.values[month] === undefined ? (
                              <span className="estimate-missing">미정</span>
                            ) : (
                              formatMM(row.values[month])
                            )}
                          </td>
                        ))}
                        <td className="document-total document-number-cell">
                          {invalid
                            ? '입력 확인'
                            : formatMM(data.months.reduce((sum, m) => sum + (row.values[m] ?? 0), 0))}
                          {!invalid && missing > 0 && <small>미정 {missing}칸 제외</small>}
                        </td>
                        <td className="document-notes-cell">{row.notes || '—'}</td>
                      </>
                    )}
                  </tr>
                );
              })}
          </tbody>
          {data.kind === 'effort' && (
            <tfoot>
              <tr>
                {select && <td />}
                <th scope="row" className="document-name-cell">
                  입력 공수 합계<small>M/M</small>
                </th>
                <td className="document-role-cell" />
                {data.months.map(month => {
                  const sum = effortTotals(data, month);
                  return (
                    <td key={month} className="document-number-cell">
                      {sum.invalid ? '입력 확인' : formatMM(sum.milli)}
                      {!sum.invalid && sum.missing > 0 && <small>미정 {sum.missing}칸 제외</small>}
                    </td>
                  );
                })}
                <td className="document-number-cell">
                  {total.invalid ? '입력 확인' : formatMM(total.milli)}
                  {!total.invalid && total.missing > 0 && <small>미정 {total.missing}칸 제외</small>}
                </td>
                <td className="document-notes-cell" />
              </tr>
            </tfoot>
          )}
        </table>
        {!data.rows.length && <p className="document-empty">{'이 문서에 저장된 항목이 없어요.'}</p>}
      </div>

      {detail && data.kind === 'effort' && (
        <Dialog title="담당 역할과 산정 근거" subtitle={detail.title} onClose={() => setDetailId(null)}>
          <div className="form-body">
            <label>
              담당 역할
              <textarea aria-label="담당 역할" value={detail.role} readOnly rows={2} />
            </label>
            <label>
              산정 근거 / 메모
              <textarea aria-label="산정 근거 / 메모" value={detail.notes} readOnly rows={4} />
            </label>
            <button className="button primary" onClick={() => setDetailId(null)}>
              표로 돌아가기
            </button>
          </div>
        </Dialog>
      )}
      {detail && data.kind === 'wbs' && (
        <Dialog title="범위와 완료 기준" subtitle={detail.title} onClose={() => setDetailId(null)}>
          <div className="form-body document-dictionary">
            <dl className="document-definition-list">
              <dt>책임 담당</dt>
              <dd>{detail.owner || '미정'}</dd>
              <dt>산출물</dt>
              <dd>{detail.deliverable || '미작성'}</dd>
              <dt>완료 기준</dt>
              <dd>{detail.acceptance || '미작성'}</dd>
              <dt>범위 · 제외 사항 · 메모</dt>
              <dd>{detail.notes || '—'}</dd>
            </dl>
            <button className="button primary" onClick={() => setDetailId(null)}>
              표로 돌아가기
            </button>
          </div>
        </Dialog>
      )}
    </fieldset>
  );
}
