import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, personTaskDates, today, weekdayName, type BoardState } from './types';
import type { Commit } from './editing';
import { absenceReasons, formatHours, loadSummary, personLoadDays, workload } from './workload';
import { WorkloadTable } from './WorkloadTable';
import {
  workloadRange,
  workloadTables,
  monthOffset,
  sumWorkload,
  formatWorkload,
  type WorkloadUnit,
  type WorkloadPeriod,
} from './workloadView';
import { useExcelExport } from './useExcelExport';
import contract from '../shared/project_contract.json' with { type: 'json' };

export function WorkloadPanel({
  state,
  canEdit,
  commit,
  busyChanged,
  focus,
  unit,
  setUnit,
  activity,
}: {
  unit: WorkloadUnit;
  setUnit: (unit: WorkloadUnit) => void;
  activity?: (signal: 'workload-monthly' | 'workload-tasks') => void;
  state: BoardState;
  canEdit: boolean;
  commit: Commit;
  busyChanged: (busy: boolean) => void;
  focus: (taskId: string, personId: string, date: string) => void;
}) {
  const clampDate = (date: string) => (date < '2000-01-01' ? '2000-01-01' : date > '2100-12-18' ? '2100-12-18' : date);
  const [from, setFrom] = useState(clampDate(state.data.startDate || today()));
  const [dailyPeriod, setDailyPeriod] = useState<WorkloadPeriod>('fortnight');
  const [monthlyPeriod, setMonthlyPeriod] = useState<WorkloadPeriod>('project');
  const [projectPage, setProjectPage] = useState(0);
  const [view, setView] = useState<'people' | 'tasks'>('people');
  const period = unit === 'monthly' ? monthlyPeriod : dailyPeriod;
  const range = workloadRange(state, unit, period, from, projectPage);
  const changeUnit = (next: WorkloadUnit) => {
    setUnit(next);
    setDay(null);
    if (next === 'monthly') {
      if (dailyPeriod === 'fortnight') {
        setMonthlyPeriod('project');
        setProjectPage(0);
      }
      activity?.('workload-monthly');
    }
  };
  const movePeriod = (offset: number) => {
    if (unit === 'monthly' && period === 'project') setProjectPage(range.page + offset);
    else
      setFrom(
        clampDate(
          period === 'fortnight'
            ? addDays(from, offset * 14)
            : monthOffset(range.from, offset * (period === 'quarter' ? 3 : 1)) + '-01',
        ),
      );
    setDay(null);
  };
  const editRevision = useRef<number | null>(null);
  const startEdit = () => {
    editRevision.current ??= state.revision;
  };
  const cancel = () => {
    setRates({});
    setHours({});
    editRevision.current = null;
    setError('');
    setMessage('');
  };
  const [rates, setRates] = useState<Record<string, Record<string, number>>>({});
  const [hours, setHours] = useState<Record<string, number>>({});
  const [personId, setPersonId] = useState(state.data.people[0]?.id ?? '');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const { exporting, exportExcel } = useExcelExport(state.data.name, (text, failed) =>
    failed ? setError(text) : setMessage(text),
  );
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  useEffect(() => {
    if (!canEdit) cancel();
  }, [canEdit]);
  const [filter, setFilter] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const dirty = Boolean(Object.keys(rates).length || Object.keys(hours).length);
  useEffect(() => {
    busyChanged(dirty || busy);
    return () => busyChanged(false);
  }, [dirty, busy, busyChanged]);
  useEffect(() => {
    if (!state.data.people.some(p => p.id === personId)) setPersonId(state.data.people[0]?.id ?? '');
  }, [state.data.people, personId]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const previewData = useMemo(
    () => ({
      ...state.data,
      people: state.data.people.map(p =>
        hours[p.id] > 0 && hours[p.id] <= 24 ? { ...p, dailyMinutes: Math.round(hours[p.id] * 60) } : p,
      ),
      tasks: state.data.tasks.map(t => ({
        ...t,
        load: {
          ...t.load,
          ...Object.fromEntries(
            Object.entries(rates[t.id] ?? {}).filter(
              ([, value]) => Number.isInteger(value) && value >= 1 && value <= 100,
            ),
          ),
        },
      })),
    }),
    [state.data, rates, hours],
  );
  const computed = useMemo(() => {
    try {
      return {
        entries: workload(
          { ...state, data: previewData },
          { from: range.from, to: range.to, personId: filter || undefined },
        ),
        error: '',
      };
    } catch (e) {
      return { entries: [], error: e instanceof Error ? e.message : '조회 범위를 줄여 주세요.' };
    }
  }, [previewData, state.schedule, range.from, range.to, filter]);
  const { entries } = computed;
  const tables = useMemo(
    () => workloadTables({ ...state, data: previewData }, unit, range.from, range.to, filter, entries),
    [previewData, state.schedule, unit, range.from, range.to, filter, entries],
  );
  const dates = unit === 'daily' ? tables.columns : [];
  const monthlyTotal = sumWorkload(
    (view === 'people' ? tables.people : tables.tasks.filter(row => !row.parentId)).flatMap(row => row.cells),
  );
  // Monthly tables do not need a daily capacity grid spanning up to 36 months.
  const peopleDays = useMemo(
    () =>
      unit === 'daily'
        ? state.data.people
            .filter(p => !filter || p.id === filter)
            .map(person => ({ person, days: personLoadDays(previewData, entries, person.id, range.from, range.to) }))
        : [],
    [unit, previewData, entries, filter, range.from, range.to],
  );
  const personEntries = useMemo(() => {
    try {
      return workload(state, { personId });
    } catch {
      return null;
    }
  }, [state.data, state.schedule, personId]);
  const selectedPerson = state.data.people.find(p => p.id === personId);
  const selectedDays = peopleDays.find(p => p.person.id === personId)?.days ?? [];
  const tasks = state.data.tasks.filter(t => t.assigneeIds.includes(personId));
  const summary = loadSummary(peopleDays.flatMap(person => person.days));
  const firstAssignment = Object.values(state.schedule)
    .map(s => s.start)
    .sort()[0];
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (editRevision.current !== state.revision)
        throw new Error('입력 중 운영 일정이 변경됐어요. 입력을 취소하고 최신 값에서 다시 편집해 주세요.');
      if (
        Object.values(hours).some(
          h => !Number.isFinite(h) || h <= 0 || h > 24 || Math.abs(h * 60 - Math.round(h * 60)) > 0.00001,
        )
      )
        throw new Error('하루 근무 시간은 1분~24시간 범위로 입력해 주세요.');
      if (Object.values(rates).some(r => Object.values(r).some(v => !Number.isInteger(v) || v < 1 || v > 100)))
        throw new Error('투입률은 1~100%의 정수로 입력해 주세요.');
      const data = {
        ...state.data,
        people: state.data.people.map(p =>
          Object.hasOwn(hours, p.id) ? { ...p, dailyMinutes: Math.round(hours[p.id] * 60) } : p,
        ),
        tasks: state.data.tasks.map(t => (rates[t.id] ? { ...t, load: { ...t.load, ...rates[t.id] } } : t)),
      };
      if (
        await commit(data, '근무 시간·투입률 변경 · 날짜 유지', {
          expectedRevision: editRevision.current,
          restore: true,
        })
      ) {
        cancel();
        setMessage('투입량을 저장했어요. 업무 날짜는 그대로예요.');
      } else setError('저장하지 못했어요. 입력값을 유지했으니 최신 일정을 확인해 주세요.');
    } catch (e) {
      setError(e instanceof Error ? e.message : '투입률을 저장하지 못했어요.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="workload-panel" aria-label="인력·공수">
      <div className="project-panel-heading">
        <div>
          <h1>인력·공수</h1>
          <p>같은 배정을 일별 시간과 월별 M/M으로 확인해요.</p>
          <p className="workload-conversion">1 M/M = {state.data.hoursPerMonth ?? contract.defaultMonthlyHours}시간</p>
        </div>
        {dirty && <span className="document-badge">저장 전 미리보기</span>}
      </div>
      <div className="document-source-tools">
        <label>
          단위
          <select aria-label="인력·공수 단위" value={unit} onChange={e => changeUnit(e.target.value as WorkloadUnit)}>
            <option value="daily">일별 시간</option>
            <option value="monthly">월별 M/M</option>
          </select>
        </label>
        <label>
          기간
          <select
            aria-label="인력·공수 기간"
            value={period}
            onChange={e => {
              const next = e.target.value as WorkloadPeriod;
              if (unit === 'monthly') setMonthlyPeriod(next);
              else setDailyPeriod(next);
              setProjectPage(0);
              setDay(null);
            }}
          >
            {unit === 'daily' && <option value="fortnight">2주</option>}
            <option value="month">월</option>
            <option value="quarter">분기</option>
            {unit === 'monthly' && <option value="project">프로젝트 전체</option>}
          </select>
        </label>
        <button
          className="button"
          disabled={period === 'project' ? range.page === 0 : range.from <= '2000-01-01'}
          onClick={() => movePeriod(-1)}
        >
          이전 {period === 'fortnight' ? '2주' : period === 'month' ? '월' : period === 'quarter' ? '분기' : '36개월'}
        </button>
        {period !== 'project' && (
          <label>
            {unit === 'monthly' ? '월·분기 기준일' : '시작일'}
            <input
              type="date"
              min="2000-01-01"
              max="2100-12-18"
              value={from}
              onChange={e => {
                if (e.target.value) {
                  setFrom(clampDate(e.target.value));
                  setDay(null);
                }
              }}
            />
          </label>
        )}
        <button
          className="button"
          disabled={period === 'project' ? range.page === range.lastPage : range.to >= '2100-12-31'}
          onClick={() => movePeriod(1)}
        >
          다음 {period === 'fortnight' ? '2주' : period === 'month' ? '월' : period === 'quarter' ? '분기' : '36개월'}
        </button>
        <label>
          보기
          <select
            aria-label="인력·공수 보기"
            value={view}
            onChange={e => {
              setView(e.target.value as 'people' | 'tasks');
              if (e.target.value === 'tasks') activity?.('workload-tasks');
            }}
          >
            <option value="people">사람별</option>
            <option value="tasks">업무별</option>
          </select>
        </label>
        <button
          className="button"
          disabled={exporting || Boolean(computed.error)}
          onClick={() =>
            exportExcel({
              board: previewData,
              schedule: state.schedule,
              exportedOn: today(),
              kind: 'workload',
              workload: { unit, from: range.from, to: range.to, personId: filter },
            })
          }
        >
          인력·공수 엑셀 다운로드
        </button>
        <button
          className="button"
          onClick={() => {
            setFrom(clampDate(today()));
            if (unit === 'monthly') setMonthlyPeriod('month');
            setDay(null);
          }}
        >
          {unit === 'monthly' ? '이번 달' : '오늘부터'}
        </button>
        <button
          className="button"
          disabled={!firstAssignment}
          onClick={() => {
            setFrom(clampDate(firstAssignment));
            if (unit === 'monthly') {
              setMonthlyPeriod('project');
              setProjectPage(0);
            }
            setDay(null);
          }}
        >
          {unit === 'monthly' ? '프로젝트 전체 처음' : '첫 배정부터'}
        </button>
        <label>
          표시할 담당자
          <select
            aria-label="인력·공수 담당자"
            value={filter}
            onChange={e => {
              setFilter(e.target.value);
              setDay(null);
              if (e.target.value) setPersonId(e.target.value);
            }}
          >
            <option value="">모든 담당자</option>
            {state.data.people.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="workload-period" role="status">
        집계 기간 {range.from} ~ {range.to}
        {period === 'project' && range.lastPage > 0
          ? ` · ${range.page + 1}/${range.lastPage + 1}페이지 (최대 36개월씩)`
          : ''}
      </p>
      {computed.error && (
        <p className="document-error" role="alert">
          {computed.error}
        </p>
      )}
      {message && (
        <p className="document-message" role="status">
          {message}
        </p>
      )}
      {!computed.error && (
        <>
          {unit === 'monthly' && (
            <div className="planning-metrics workload-monthly-total" aria-label="월별 공수 합계">
              <div>
                <span>확인된 합계</span>
                <strong>{formatWorkload(monthlyTotal.known, unit)} M/M</strong>
              </div>
              <div>
                <span>미정 칸</span>
                <strong>{monthlyTotal.unknown}칸</strong>
              </div>
            </div>
          )}
          {unit === 'daily' && (
            <>
              <div className="planning-metrics" aria-label="조회 기간 인력 요약">
                <div>
                  <span>확인된 배정 / 가능 시간</span>
                  <strong>
                    {formatHours(summary.minutes)} <small>/ {formatHours(summary.capacity)}시간</small>
                  </strong>
                  <small>
                    {range.from} ~ {range.to} · 선택한 담당자 기준
                  </small>
                </div>
                <div>
                  <span>초과 배정</span>
                  <strong>
                    {summary.over} <small>건</small>
                  </strong>
                  <small>사람·날짜별 집계 · 여유일과 상쇄하지 않아요</small>
                </div>
                <div>
                  <span>투입률 미정</span>
                  <strong>
                    {summary.unknown} <small>건</small>
                  </strong>
                  <small>미정 업무는 확인된 배정 시간에 포함하지 않아요</small>
                </div>
              </div>
            </>
          )}
          {unit === 'daily' && view === 'people' ? (
            <>
              <div className="workload-legend">
                <span>각 칸: 배정률 · 배정 / 가능 시간</span>
                <span className="load-over">초과</span>
                <span className="load-unknown">미정</span>
                <span className="load-off">휴무</span>
                <span>칸을 누르면 해당 날짜의 업무를 볼 수 있어요</span>
              </div>
              <div
                className="document-table-scroll"
                tabIndex={0}
                role="region"
                aria-label="담당자별 인력·공수 표 스크롤"
              >
                <table className="document-table workload-grid">
                  <caption className="visually-hidden">
                    {range.from}부터 {range.to}까지 담당자별 배정률과 배정/가능 시간. 주말은 표에서 생략합니다.
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col" className="document-name-cell">
                        담당자
                      </th>
                      {dates.map(date => (
                        <th scope="col" key={date}>
                          {date.slice(5)}
                          <small>{weekdayName(date)}</small>
                        </th>
                      ))}
                      <th scope="col">
                        기간 합계<small>배정 / 가능 시간</small>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {peopleDays.map(({ person, days }) => {
                      const total = loadSummary(days);
                      return (
                        <tr key={person.id}>
                          <th scope="row" className="document-name-cell">
                            <button
                              aria-pressed={personId === person.id}
                              onClick={() => {
                                setPersonId(person.id);
                                setDay(null);
                              }}
                              style={{ borderLeft: `4px solid ${person.color}` }}
                            >
                              {person.name}
                            </button>
                          </th>
                          {dates.map(date => {
                            const cell = days.find(d => d.date === date)!,
                              over = cell.minutes > cell.capacity;
                            const label = cell.unknown
                              ? over
                                ? '초과 · 미정'
                                : '미정'
                              : over
                                ? '초과'
                                : cell.capacity === 0
                                  ? '휴무'
                                  : `${Math.round((cell.minutes / cell.capacity) * 100)}%`;
                            return (
                              <td key={date}>
                                <button
                                  className={
                                    over
                                      ? 'load-over'
                                      : cell.unknown
                                        ? 'load-unknown'
                                        : cell.capacity === 0
                                          ? 'load-off'
                                          : cell.minutes
                                            ? 'load-assigned'
                                            : ''
                                  }
                                  aria-pressed={personId === person.id && day === date}
                                  aria-label={`${person.name} ${date} ${cell.unknown ? '투입률 확인 필요, ' : ''}${formatHours(cell.minutes)}시간 배정, ${formatHours(cell.capacity)}시간 가능${over ? ', 초과' : ''}`}
                                  onClick={() => {
                                    setPersonId(person.id);
                                    setDay(date);
                                  }}
                                >
                                  <strong>{label}</strong>
                                  <small>
                                    {cell.unknown ? '확인된 ' : ''}
                                    {formatHours(cell.minutes)} / {formatHours(cell.capacity)}h
                                  </small>
                                </button>
                              </td>
                            );
                          })}
                          <td className="document-total">
                            {total.unknown
                              ? '미정 포함'
                              : total.percent === null
                                ? '—'
                                : `${Math.round(total.percent)}%`}
                            <small>
                              {formatHours(total.minutes)} / {formatHours(total.capacity)}h
                            </small>
                            {total.over > 0 && <small>초과 {total.over}일</small>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <WorkloadTable
              rows={view === 'tasks' ? tables.tasks : tables.people}
              columns={tables.columns}
              unit={unit}
              tasks={view === 'tasks'}
            />
          )}
        </>
      )}
      <details className="planning-help">
        <summary>투입률·가능 시간은 어떻게 계산하나요?</summary>
        <p>
          배정 시간 = 그날 업무에 배정된 사람의 하루 근무 시간 × 업무 투입률. 하루 8시간인 사람에게 두 업무를 각각 50%로
          배정하면 각 4시간, 총 8시간이에요. 비율 변경은 날짜를 움직이지 않아요.
        </p>
        <p>
          가능 시간은 주말·공통 휴무·휴가·비워 두기를 제외한 시간이에요. ‘일정 유지’ 휴가에도 배정이 남으면 초과로
          표시해요. 겹친 업무에 비율을 정하지 않으면 미정이며 임의로 50%씩 나누지 않아요. 총합에 여유가 있어도 특정
          날짜의 초과 배정은 별도로 확인하세요.
        </p>
      </details>
      {selectedPerson ? (
        <div className="workload-person">
          <div className="project-panel-heading">
            <h2>
              {selectedPerson.name}
              {day ? ` · ${day}` : ' · 배정 설정'}
            </h2>
            {day && (
              <button className="button" onClick={() => setDay(null)}>
                전체 배정 보기
              </button>
            )}
          </div>
          {day && (
            <p className="workload-day-note">
              {absenceReasons(state.data, personId, day).join(' / ') || '근무 가능일'} ·{' '}
              {formatHours(selectedDays.find(d => d.date === day)?.capacity ?? 0)}시간 가능
            </p>
          )}
          {canEdit && (
            <div className="document-source-tools">
              <label>
                하루 근무 시간
                <input
                  readOnly={busy}
                  type="number"
                  min={0}
                  max={24}
                  step="0.1"
                  value={hours[personId] ?? (selectedPerson.dailyMinutes ?? contract.defaultDailyMinutes) / 60}
                  onChange={e => {
                    startEdit();
                    setHours(old => ({ ...old, [personId]: Number(e.target.value) }));
                  }}
                />
              </label>
              <button className="button primary" disabled={!dirty || busy} onClick={() => void save()}>
                투입량 저장
              </button>
              <button className="button" disabled={!dirty || busy} onClick={cancel}>
                투입량 입력 취소
              </button>
            </div>
          )}
          {error && (
            <p ref={errorRef} className="document-error" role="alert">
              {error}
            </p>
          )}
          <p>
            각 투입률은 이 사람이 해당 업무에 배정된 모든 날짜에 적용돼요. 특정 하루만 다른 비율을 주는 기능은 아직
            없어요. 합계가 100%를 넘으면 경고하지만 저장할 수 있어요.
          </p>
          <div className="document-table-scroll">
            <table className="document-table">
              <caption className="visually-hidden">{selectedPerson.name}의 업무별 실제 배정 기간과 투입률</caption>
              <thead>
                <tr>
                  <th scope="col">배정 업무</th>
                  <th scope="col">이 사람의 배정 기간</th>
                  <th scope="col">하루 투입률 (%)</th>
                  <th scope="col">운영 일정</th>
                </tr>
              </thead>
              <tbody>
                {tasks
                  .filter(
                    t => !day || entries.some(e => e.taskId === t.id && e.personId === personId && e.date === day),
                  )
                  .map(task => {
                    const assignedDates = personTaskDates(task, state.schedule[task.id], personId);
                    const unknown =
                      !personEntries ||
                      personEntries.some(e => e.taskId === task.id && e.personId === personId && e.percent === null);
                    const percent = rates[task.id]?.[personId] ?? task.load?.[personId] ?? (unknown ? '' : 100);
                    return (
                      <tr key={task.id}>
                        <th scope="row">{task.title}</th>
                        <td>
                          {assignedDates.length ? (
                            <>
                              {assignedDates[0]} ~ {assignedDates.at(-1)}
                              <small>실제 배정 {assignedDates.length}일 · 중간 휴무·공백 제외</small>
                            </>
                          ) : (
                            '미배정'
                          )}
                        </td>
                        <td>
                          {canEdit ? (
                            <input
                              readOnly={busy}
                              type="number"
                              min={1}
                              max={100}
                              step={1}
                              placeholder="확인 필요"
                              aria-label={`${task.title} ${selectedPerson.name} 투입률`}
                              value={percent}
                              onChange={e => {
                                startEdit();
                                setRates(old => ({
                                  ...old,
                                  [task.id]: { ...old[task.id], [personId]: Number(e.target.value) },
                                }));
                              }}
                            />
                          ) : String(percent) === '' ? (
                            '확인 필요'
                          ) : (
                            `${percent}%`
                          )}
                        </td>
                        <td>
                          <button
                            className="button"
                            disabled={dirty || busy || !assignedDates.length}
                            onClick={() => focus(task.id, personId, day ?? assignedDates[0])}
                          >
                            간트에서 보기
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          {day && selectedDays.find(d => d.date === day)?.entries.length === 0 && <p>이 날 배정된 업무가 없어요.</p>}
        </div>
      ) : (
        <p className="document-empty">일정 화면에서 담당자를 추가하면 인력·공수를 볼 수 있어요.</p>
      )}
    </section>
  );
}
