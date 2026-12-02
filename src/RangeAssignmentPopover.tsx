import { limits } from './boardContract';
import type { Commit } from './editing';
import { useMemo, useState } from 'react';
import { Popover, type DayAnchor } from './DayPopover';
import { assignDateRange, rangeWorkDates } from './rangeAssignment';
import { calculateSchedule } from './scheduling';
import { shortDate, personNames, type Board, type BoardState, type Task } from './types';
import type { RangeSelection } from './useRangeSelection';

type Props = {
  reserve: (personIds?: string[]) => void;
  board: Board;
  schedule: BoardState['schedule'];
  task: Task;
  range: RangeSelection;
  anchor: DayAnchor;
  saving: boolean;
  commit: Commit;
  onClose: () => void;
};
export function RangeAssignmentPopover({
  board,
  schedule,
  task,
  range,
  anchor,
  saving,
  commit,
  onClose,
  reserve,
}: Props) {
  const available = useMemo(
    () => board.people.map(p => ({ ...p, dates: rangeWorkDates(board, range.start, range.end, p.id) })),
    [board, range],
  );
  const [people, setPeople] = useState<string[]>(() =>
    available
      .filter(
        p =>
          p.dates.length > 0 &&
          p.dates.length <= limits.duration &&
          (p.id === range.personId || board.people.length === 1),
      )
      .map(p => p.id),
  );
  const [error, setError] = useState('');
  const replacing = people.filter(id => task.assigneeIds.includes(id));
  const commonDays = rangeWorkDates(board, range.start, range.end).length;
  const preview = useMemo(() => {
    if (!people.length) return null;
    try {
      const data = assignDateRange(board, task.id, people, range.start, range.end);
      const after = calculateSchedule(data);
      return {
        data,
        changed: board.tasks.filter(
          t => t.id !== task.id && JSON.stringify(schedule[t.id]) !== JSON.stringify(after[t.id]),
        ).length,
      };
    } catch (e) {
      return { error: e instanceof Error ? e.message : '배정할 구간을 확인해 주세요.' };
    }
  }, [board, schedule, task, people, range]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!preview?.data) {
      setError(preview?.error || '배정할 담당자를 선택해 주세요.');
      return;
    }
    if (
      await commit(preview.data, `날짜 범위 배정 · ${personNames(board, people)} · ${task.title}`, {
        intent: { kind: 'range', taskId: task.id, people, start: range.start, end: range.end },
      })
    )
      onClose();
  };
  return (
    <Popover title="선택한 날짜에 배정" anchor={anchor} onClose={onClose}>
      <form className="assignment-form range-assignment-form" onSubmit={save}>
        <strong className="assignment-task-title">{task.title}</strong>
        <div className="range-assignment-dates">
          {shortDate(range.start)} → {shortDate(range.end)}
          <span>{commonDays}업무일 · 일정 조정 휴가·비워 두기는 일수에서 제외</span>
        </div>
        <fieldset>
          <legend>
            담당자 선택 <span>여러 명 선택 가능</span>
          </legend>
          <div className="range-assignment-people">
            {available.map(p => (
              <label key={p.id} className={!p.dates.length || p.dates.length > limits.duration ? 'unavailable' : ''}>
                <input
                  type="checkbox"
                  aria-label={p.name}
                  disabled={saving || !p.dates.length || p.dates.length > limits.duration}
                  checked={people.includes(p.id)}
                  onChange={e => {
                    setError('');
                    setPeople(e.target.checked ? [...people, p.id] : people.filter(id => id !== p.id));
                  }}
                />
                <span className="person-dot" style={{ background: p.color }} />
                <span>
                  {p.name}
                  <small>{task.assigneeIds.includes(p.id) ? '선택하면 기존 배정 변경' : '새 배정'}</small>
                </span>
                <strong>
                  {p.dates.length > limits.duration
                    ? `${limits.duration}일 초과`
                    : p.dates.length
                      ? `${p.dates.length}일`
                      : '배정 가능일 없음'}
                </strong>
              </label>
            ))}
          </div>
        </fieldset>
        {!available.length && <p className="assignment-note">상단 ‘담당자 관리’에서 담당자를 먼저 추가해 주세요.</p>}
        {replacing.length > 0 && (
          <p className="range-replacement-note">
            {personNames(board, replacing)}의 기존 배정을 이 구간으로 바꿉니다. 선택하지 않은 담당자의 배정은
            유지됩니다.
          </p>
        )}
        {preview && 'data' in preview && (
          <p className="assignment-note">
            {preview.changed
              ? `다른 업무 ${preview.changed}개의 일정도 자동으로 조정됩니다.`
              : '선택한 담당자의 날짜와 일수가 적용됩니다.'}
          </p>
        )}
        {(error || (preview && 'error' in preview)) && (
          <p className="form-error" role="alert">
            {error || preview?.error}
          </p>
        )}
        <button
          className="button small"
          type="button"
          disabled={saving}
          onClick={() => reserve(people.length ? people : range.personId ? [range.personId] : undefined)}
        >
          이 구간 비워 두기
        </button>
        <div className="assignment-footer">
          <button className="button" type="button" disabled={saving} onClick={onClose}>
            취소
          </button>
          <span className="spacer" />
          <button className="button primary" disabled={saving || !preview || !('data' in preview)}>
            {saving ? '저장 중…' : '이 구간에 배정'}
          </button>
        </div>
      </form>
    </Popover>
  );
}
