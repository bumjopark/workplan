import { limits } from './boardContract';
import type { Commit } from './editing';
import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Pencil, Trash2 } from 'lucide-react';
import { Dialog } from './Dialog';
import { AdjustmentPeople } from './AdjustmentPeople';
import { applyPersonChange, type PersonChange } from './personChanges';
import { calculateSchedule } from './scheduling';
import { labelPersonPreview, type BoardPreview } from './personPreview';
import { personTaskDates, shortDate, today, uid, type Board, type ScheduledTask } from './types';

type Props = {
  board: Board;
  schedule: Record<string, ScheduledTask>;
  saving: boolean;
  commit: Commit;
  onClose: () => void;
  onSaved?: () => void;
  initialPersonId?: string;
  initialPersonIds?: string[];
  initialStart?: string;
  initialEnd?: string;
  initialTab?: 'reserve' | 'shift';
  onPreview?: (preview: BoardPreview | null) => void;
  initialEditingId?: string;
};
export function PersonScheduleDialog({
  board,
  schedule: before,
  saving,
  commit,
  onClose,
  onSaved = onClose,
  initialPersonId,
  initialPersonIds,
  initialStart,
  initialEnd,
  initialTab = 'reserve',
  onPreview,
  initialEditingId = '',
}: Props) {
  const [people, setPeople] = useState(
    initialPersonIds ?? [initialPersonId ?? board.people[0]?.id].filter((id): id is string => Boolean(id)),
  );
  const [tab, setTab] = useState(initialTab);
  const [start, setStart] = useState(initialStart || today());
  const [end, setEnd] = useState(initialEnd || initialStart || today());
  const [label, setLabel] = useState(board.reservedTimes?.find(r => r.id === initialEditingId)?.label ?? '');
  const [editingId, setEditingId] = useState(initialEditingId);
  const [newId] = useState(uid);
  const [days, setDays] = useState('1');
  const [scope, setScope] = useState(initialStart ? 'from' : 'all');
  const [from, setFrom] = useState(initialStart || today());
  const [pickedRange, setPickedRange] = useState(
    Boolean(initialTab === 'shift' && initialStart && initialEnd && initialEnd > initialStart),
  );
  const [error, setError] = useState('');
  const names = board.people
    .filter(p => people.includes(p.id))
    .map(p => p.name)
    .join(', ');
  const existing = (board.reservedTimes ?? [])
    .filter(r => people.includes(r.personId))
    .sort((a, b) => a.start.localeCompare(b.start));
  const dateChange = useMemo<PersonChange>(
    () => ({
      mode: tab,
      personId: people[0] ?? '',
      personIds: people,
      start,
      end,
      id: newId,
      editingId: editingId || undefined,
      label: '',
      shiftDays: tab === 'shift' && !pickedRange ? Number(days) : undefined,
      from: scope === 'from' ? from : undefined,
    }),
    [tab, people, start, end, newId, editingId, pickedRange, days, scope, from],
  );
  const change = { ...dateChange, label: label.trim() || '여유 시간' };
  const datesPreview = useMemo(() => {
    try {
      const result = applyPersonChange(board, dateChange),
        data = result.board;
      const after = calculateSchedule(data);
      const afterTasks = new Map(data.tasks.map(t => [t.id, t]));
      const changes = board.tasks.flatMap(t =>
        people.flatMap(personId => {
          const oldDates = personTaskDates(t, before[t.id], personId),
            newDates = personTaskDates(afterTasks.get(t.id)!, after[t.id], personId);
          return oldDates.join() === newDates.join()
            ? []
            : [
                {
                  id: `${t.id}-${personId}`,
                  taskId: t.id,
                  title: t.title,
                  person: board.people.find(p => p.id === personId)?.name,
                  before: oldDates,
                  after: newDates,
                },
              ];
        }),
      );
      return {
        board: data,
        schedule: after,
        changes,
        count: new Set(changes.map(c => c.taskId)).size,
        workDays: result.days,
        daysByPerson: result.daysByPerson,
      };
    } catch (e) {
      return { error: e instanceof Error ? e.message : '날짜와 기간을 확인해 주세요.' };
    }
  }, [board, before, dateChange, people]);
  const preview = useMemo(() => {
    if (!datesPreview.board) return datesPreview;
    try {
      return labelPersonPreview(datesPreview, board, { mode: tab, label, editingId });
    } catch (failure) {
      return { error: failure instanceof Error ? failure.message : '메모를 확인해 주세요.' };
    }
  }, [datesPreview, board, tab, label, editingId]);
  useEffect(() => {
    onPreview?.(preview.board ? preview : null);
    return () => onPreview?.(null);
  }, [preview, onPreview]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!preview.board) return;
    const description =
      tab === 'reserve'
        ? `비워 두기 ${editingId ? '수정' : '등록'} · ${names} · ${start}~${end}`
        : `전체 일정 미루기 · ${names} · ${pickedRange ? `${start} → ${end}` : `${days}업무일 · ${scope === 'all' ? '전체' : from + '부터'}`}`;
    if (await commit(preview.board, description, { intent: { kind: 'person', change } })) onSaved();
  };
  return (
    <Dialog
      title="담당자 일정 조정"
      subtitle="선택한 담당자들의 날짜를 비워 두거나, 업무들을 함께 미룹니다."
      onClose={onClose}
      wide
      floating
    >
      <form className="form-body person-schedule-form" onSubmit={save}>
        <AdjustmentPeople
          people={board.people}
          selected={people}
          disabled={saving}
          onChange={ids => {
            setPeople(ids);
            setEditingId('');
            setError('');
          }}
        />
        <div className="task-create-mode" role="group" aria-label="일정 조정 방식">
          <button
            type="button"
            aria-pressed={tab === 'reserve'}
            disabled={saving}
            onClick={() => {
              setTab('reserve');
              setError('');
            }}
          >
            비워 두기
          </button>
          <button
            type="button"
            aria-pressed={tab === 'shift'}
            disabled={saving}
            onClick={() => {
              setTab('shift');
              setEditingId('');
              setError('');
            }}
          >
            전체 미루기
          </button>
        </div>
        {tab === 'reserve' ? (
          <>
            <p className="person-adjust-note">
              이 기간에는 {names || '선택한 담당자'}의 업무가 들어오지 않습니다. 휴가와 별도로 관리하며, 일정을 미뤄도
              비워 둔 날짜는 유지됩니다.
            </p>
            <div className="form-grid">
              <label>
                비워둘 시작일
                <input
                  type="date"
                  required
                  min="2000-01-01"
                  max="2100-12-31"
                  disabled={saving}
                  value={start}
                  onChange={e => {
                    setStart(e.target.value);
                    if (e.target.value > end) setEnd(e.target.value);
                  }}
                />
              </label>
              <label>
                비워둘 종료일
                <input
                  type="date"
                  required
                  min={start}
                  max="2100-12-31"
                  disabled={saving}
                  value={end}
                  onChange={e => setEnd(e.target.value)}
                />
              </label>
            </div>
            <label>
              비워 두기 메모
              <input
                maxLength={80}
                value={label}
                disabled={saving}
                placeholder="여유 시간, 고객사 일정 대기 등 (선택)"
                onChange={e => setLabel(e.target.value)}
              />
            </label>
            {editingId && (
              <button
                type="button"
                className="button small"
                disabled={saving}
                onClick={() => {
                  setEditingId('');
                  setLabel('');
                }}
              >
                수정 취소 · 새 구간 입력
              </button>
            )}
            {existing.length > 0 && (
              <details className="reserved-list" open>
                <summary>비워 둔 구간 {existing.length}개</summary>
                {existing.map(r => {
                  const name = board.people.find(p => p.id === r.personId)?.name;
                  return (
                    <div key={r.id}>
                      <span>
                        <strong>
                          {shortDate(r.start)} → {shortDate(r.end)}
                        </strong>
                        <small>
                          {name} · {r.label}
                        </small>
                      </span>
                      <button
                        className="icon-button"
                        type="button"
                        aria-label={`${r.start} 비워 두기 수정`}
                        disabled={saving}
                        onClick={() => {
                          setPeople([r.personId]);
                          setEditingId(r.id);
                          setStart(r.start);
                          setEnd(r.end);
                          setLabel(r.label);
                          setError('');
                        }}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        className="icon-button"
                        type="button"
                        aria-label={`${r.start} 비워 두기 해제`}
                        disabled={saving}
                        onClick={async () => {
                          try {
                            const change: PersonChange = { ...r, mode: 'reserve', editingId: r.id, deleting: true };
                            if (
                              await commit(
                                applyPersonChange(board, change).board,
                                `비워 두기 해제 · ${name} · ${r.start}~${r.end}`,
                                { intent: { kind: 'person', change } },
                              )
                            )
                              onSaved();
                          } catch (e) {
                            setError(e instanceof Error ? e.message : '해제할 구간을 확인해 주세요.');
                          }
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })}
              </details>
            )}
          </>
        ) : (
          <>
            {pickedRange ? (
              <p className="person-adjust-note">
                {shortDate(start)} → {shortDate(end)} · 선택한 날짜를 기준으로 담당자별로 미룹니다.{' '}
                <button className="button small" type="button" disabled={saving} onClick={() => setPickedRange(false)}>
                  업무일 수로 입력
                </button>
              </p>
            ) : (
              <>
                <div className="form-grid">
                  <label>
                    미룰 업무일 수
                    <input
                      type="number"
                      required
                      min={1}
                      max={limits.duration}
                      step={1}
                      disabled={saving}
                      value={days}
                      onChange={e => setDays(e.target.value)}
                    />
                  </label>
                  <label>
                    대상 일정
                    <select
                      aria-label="미룰 일정 범위"
                      value={scope}
                      disabled={saving}
                      onChange={e => setScope(e.target.value)}
                    >
                      <option value="all">전체 일정 (과거 포함)</option>
                      <option value="from">지정한 날짜부터</option>
                    </select>
                  </label>
                </div>
                {scope === 'from' && (
                  <label>
                    미루기 기준일
                    <input
                      type="date"
                      required
                      min="2000-01-01"
                      max="2100-12-31"
                      disabled={saving}
                      value={from}
                      onChange={e => setFrom(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            <p className="person-adjust-note">
              {!pickedRange && scope === 'all'
                ? '과거에 배정된 부분도 포함합니다.'
                : '기준일 전의 작업은 그대로 두고, 기준일부터 배정된 부분만 이동합니다.'}{' '}
              담당자별 업무일을 기준으로 미루며, 일정 사이의 빈 업무일 수를 유지합니다. 주말·휴무·일정 조정 휴가·비워 둔
              날짜는 건너뜁니다.
            </p>
          </>
        )}
        {preview.board && (
          <section className="person-adjust-preview" aria-label="변경 미리보기">
            <strong>
              <CalendarClock size={15} />
              {tab === 'reserve'
                ? `${preview.workDays}업무일 비워 두기 · ${preview.count}개 업무 조정`
                : `${preview.count}개 업무 · ${pickedRange ? '선택한 날짜로' : days + '업무일 뒤로'}`}
            </strong>
            {preview.daysByPerson && (
              <p>
                {board.people
                  .filter(p => people.includes(p.id))
                  .map(
                    p =>
                      `${p.name} ${preview.daysByPerson![p.id] ? `${preview.daysByPerson![p.id]}업무일 뒤로` : '이동할 배정 없음'}`,
                  )
                  .join(' · ')}
              </p>
            )}
            {preview.changes.length > 0 ? (
              <div className="person-adjust-table">
                <table>
                  <thead>
                    <tr>
                      <th>업무 · 담당자</th>
                      <th>현재</th>
                      <th>변경 후</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.changes.map(c => (
                      <tr key={c.id}>
                        <td>
                          {c.title} · {c.person}
                        </td>
                        <td>
                          {shortDate(c.before[0])} → {shortDate(c.before.at(-1)!)}
                        </td>
                        <td>
                          {shortDate(c.after[0])} → {shortDate(c.after.at(-1)!)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>현재 배정된 업무의 날짜는 바뀌지 않습니다.</p>
            )}
            <p>저장을 눌러야 적용되며, 변경 내역에서 한 번에 되돌릴 수 있습니다.</p>
          </section>
        )}
        {(error || preview.error) && (
          <p className="form-error" role="alert">
            {error || preview.error}
          </p>
        )}
        <div className="dialog-footer">
          <button type="button" className="button" disabled={saving} onClick={onClose}>
            취소
          </button>
          <span className="spacer" />
          <button className="button primary" disabled={saving || !preview.board}>
            {saving
              ? '저장 중…'
              : tab === 'reserve'
                ? editingId
                  ? '구간 수정'
                  : '비워 두기 저장'
                : '전체 미루기 적용'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
