import { useState } from 'react';
import {
  baselineMonth,
  differenceMM,
  formatMilliMM,
  formatMM,
  type BaselineComparison,
  type BaselineData,
  type BaselineMMComparison,
} from './baselines';
import { statusLabels } from './taskHierarchy';

export function BaselineView({ data, comparison }: { data: BaselineData; comparison?: BaselineComparison }) {
  const [view, setView] = useState<'wbs' | 'people' | 'tasks'>('wbs');
  const [page, setPage] = useState(0);
  const allMonths = comparison?.months ?? data.months;
  const lastPage = Math.max(0, Math.ceil(allMonths.length / 36) - 1),
    currentPage = Math.min(page, lastPage);
  const months = allMonths.slice(currentPage * 36, (currentPage + 1) * 36);
  const hours = comparison?.hoursPerMonth ?? data.hoursPerMonth;
  const delta = (value: number | null) =>
    value === null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}`;
  const mm = (minutes: number, unknown: boolean) =>
    unknown ? (
      <>
        미정<small>확인된 {formatMM(minutes, hours)}</small>
      </>
    ) : (
      formatMM(minutes, hours)
    );
  const comparisonRows: BaselineMMComparison[] = comparison
    ? view === 'people'
      ? comparison.people
      : comparison.taskMM
    : [];
  const snapshotRows: { title: string; number?: string; monthly: BaselineData['tasks'][number]['monthly'] }[] =
    view === 'people' ? data.rows.filter(row => row.rowKind === 'person') : data.tasks;
  const numbered = view === 'tasks';
  return (
    <section className="baseline-view" aria-label={comparison ? '기준선 현재와 비교' : '기준선 저장 내용'}>
      <p className="baseline-conversion">1 M/M = {hours}시간</p>
      {comparison && comparison.originalHours !== hours && (
        <p className="baseline-conversion-notice" role="status">
          현재 환산 기준 1 M/M = {hours}시간으로 두 쪽을 비교해요. 기준선 저장 당시에는 {comparison.originalHours}
          시간이었어요.
        </p>
      )}
      <div className="document-source-tools">
        <label>
          표 보기
          <select
            aria-label="기준선 표 보기"
            value={view}
            onChange={event => {
              setView(event.target.value as typeof view);
              setPage(0);
            }}
          >
            <option value="wbs">WBS</option>
            <option value="people">사람별 M/M</option>
            <option value="tasks">업무별 M/M</option>
          </select>
        </label>
        {view !== 'wbs' && allMonths.length > 36 && (
          <>
            <button className="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
              이전 36개월
            </button>
            <span>
              {currentPage + 1}/{lastPage + 1}페이지
            </span>
            <button className="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>
              다음 36개월
            </button>
          </>
        )}
      </div>
      <div className="document-table-scroll" role="region" tabIndex={0} aria-label="기준선 표 스크롤">
        {view === 'wbs' ? (
          comparison ? (
            <table className="document-table baseline-comparison-table">
              <caption className="visually-hidden">업무별 시작·종료 비교</caption>
              <thead>
                <tr>
                  {[
                    '구분',
                    '번호',
                    '업무명',
                    '기준선 시작',
                    '현재 시작',
                    '시작 이동 (근무일)',
                    '기준선 종료',
                    '현재 종료',
                    '종료 이동 (근무일)',
                  ].map(label => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comparison.tasks.map((row, i) => (
                  <tr key={i}>
                    <td>
                      {row.change === 'added'
                        ? '기준선 이후 추가'
                        : row.change === 'deleted'
                          ? '기준선 이후 삭제'
                          : '기존 업무'}
                    </td>
                    <td>{row.before?.number ?? row.after!.number}</td>
                    <th scope="row">{row.before?.title ?? row.after!.title}</th>
                    <td>{row.before?.start || '—'}</td>
                    <td>{row.after?.start || '—'}</td>
                    <td>{delta(row.start)}</td>
                    <td>{row.before?.end || '—'}</td>
                    <td>{row.after?.end || '—'}</td>
                    <td>{delta(row.end)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="document-table baseline-wbs-table">
              <caption className="visually-hidden">저장한 기준선 WBS</caption>
              <thead>
                <tr>
                  {[
                    '번호',
                    '업무명',
                    '상위',
                    '카테고리',
                    '마일스톤',
                    '상태',
                    '진행률',
                    '시작',
                    '종료',
                    '근무일',
                    '담당자',
                    '책임',
                    '산출물',
                    '완료 기준',
                  ].map(label => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.tasks.map(task => (
                  <tr key={task.number} className={task.summary ? 'workload-summary' : undefined}>
                    <td>{task.number}</td>
                    <th scope="row">{task.title}</th>
                    <td>{task.parentNumber || '—'}</td>
                    <td>{task.category}</td>
                    <td>{task.milestone ? '마일스톤' : '—'}</td>
                    <td>{statusLabels[task.status]}</td>
                    <td>{task.progress}%</td>
                    <td>{task.start || '—'}</td>
                    <td>{task.end || '—'}</td>
                    <td>{task.days}</td>
                    <td>{task.role || '—'}</td>
                    <td>{task.owner}</td>
                    <td>{task.deliverable}</td>
                    <td>{task.acceptance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <table className="document-table workload-values baseline-mm-table">
            <caption className="visually-hidden">
              {view === 'people' ? '사람별' : '업무별'} {comparison ? 'M/M 비교' : '기준선 M/M'}
            </caption>
            <thead>
              <tr>
                {numbered && <th scope="col">번호</th>}
                <th scope="col">{view === 'people' ? '담당자' : '업무명'}</th>
                {months.map(month =>
                  comparison ? (
                    <th key={month} colSpan={3} scope="colgroup">
                      {month}
                    </th>
                  ) : (
                    <th key={month} scope="col">
                      {month}
                    </th>
                  ),
                )}
              </tr>
              {comparison && (
                <tr>
                  {numbered && <th scope="col" />}
                  <th scope="col">항목</th>
                  {months.flatMap(month =>
                    ['기준선', '현재', '차이'].map(label => (
                      <th key={month + label} scope="col">
                        {label}
                      </th>
                    )),
                  )}
                </tr>
              )}
            </thead>
            <tbody>
              {comparison
                ? comparisonRows.map((row, i) => (
                    <tr key={i}>
                      {numbered && <td>{row.number}</td>}
                      <th scope="row">{row.title}</th>
                      {months.flatMap(month => {
                        const cell = row.months[month],
                          difference = formatMilliMM(differenceMM(cell.before, cell.after, hours), true);
                        return [
                          <td key={month + 'before'}>{mm(cell.before.minutes, cell.before.unknown)}</td>,
                          <td key={month + 'after'}>{mm(cell.after.minutes, cell.after.unknown)}</td>,
                          <td key={month + 'delta'} className={cell.unknown ? 'load-unknown' : undefined}>
                            {cell.unknown ? (
                              <>
                                미정<small>확인된 차이 {difference}</small>
                              </>
                            ) : (
                              difference
                            )}
                          </td>,
                        ];
                      })}
                    </tr>
                  ))
                : snapshotRows.map((row, i) => (
                    <tr key={i}>
                      {numbered && <td>{row.number}</td>}
                      <th scope="row">{row.title}</th>
                      {months.map(month => {
                        const cell = baselineMonth(row.monthly, month);
                        return (
                          <td key={month} className={cell.unknown ? 'load-unknown' : undefined}>
                            {mm(cell.minutes, cell.unknown)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
