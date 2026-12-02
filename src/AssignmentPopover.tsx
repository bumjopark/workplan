import { limits } from './boardContract';
import type { Commit } from './editing';
import { useMemo, useState, type ReactNode } from 'react';
import { CalendarDays, UserRoundMinus } from 'lucide-react';
import { Popover, type DayAnchor } from './DayPopover';
import { calculateSchedule, editIndependentAssignments, unassignScope } from './scheduling';
import { applyAssignment } from './assignmentChanges';
import { hasAssignment, participationFor, shortDate, type Board, type BoardState, type Task } from './types';

type Props = {
  board: Board;
  schedule: BoardState['schedule'];
  task: Task;
  anchor: DayAnchor;
  saving: boolean;
  commit: Commit;
  onClose: () => void;
};
export function AssignmentPopover(props: Props) {
  return props.task.allocations ? <IndependentAssignmentPopover {...props} /> : <LegacyAssignmentPopover {...props} />;
}
function LegacyAssignmentPopover({ board, schedule, task, anchor, saving, commit, onClose }: Props) {
  const assigned = hasAssignment(task);
  const [people, setPeople] = useState(task.assigneeIds);
  const [duration, setDuration] = useState(String(task.duration ?? ''));
  const [date, setDate] = useState(schedule[task.id]?.start ?? '');
  const [dateChanged, setDateChanged] = useState(false);
  const [position, setPosition] = useState(assigned ? '__keep' : '__end');
  const [error, setError] = useState('');
  const [ranges, setRanges] = useState<Record<string, { startDay: number; days: string }>>(() =>
    Object.fromEntries(
      (task.participation ?? []).map(p => [p.personId, { startDay: p.startDay, days: String(p.days) }]),
    ),
  );
  const totalDays = Number(duration);
  const rangeFor = (id: string) => ranges[id] ?? { startDay: 1, days: duration };
  const participation = useMemo(
    () =>
      people
        .filter(id => ranges[id])
        .map(personId => ({ personId, startDay: ranges[personId].startDay, days: Number(ranges[personId].days) })),
    [people, ranges],
  );
  const validRanges =
    Number.isInteger(totalDays) &&
    totalDays >= 1 &&
    totalDays <= limits.duration &&
    participation.every(
      p => Number.isInteger(p.days) && p.days >= 1 && p.startDay >= 1 && p.startDay + p.days - 1 <= totalDays,
    );
  const previewDates = useMemo(() => {
    if (!validRanges || !people.length) return schedule[task.id]?.dates ?? [];
    try {
      const preview = applyAssignment(board, {
        taskId: task.id,
        people,
        duration: totalDays,
        participation,
        dateChanged,
        date,
        position,
      });
      return calculateSchedule(preview)[task.id].dates;
    } catch {
      return [];
    }
  }, [board, task, schedule, validRanges, people, totalDays, participation, dateChanged, date, position]);
  const queue = board.tasks
    .filter(t => t.id !== task.id && hasAssignment(t) && t.assigneeIds.some(id => people.includes(id)))
    .sort((a, b) => schedule[a.id].start.localeCompare(schedule[b.id].start));
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!people.length) {
      setError('배정할 담당자를 선택해 주세요.');
      return;
    }
    const days = Number(duration);
    if (!Number.isInteger(days) || days < 1 || days > limits.duration) {
      setError(`근무일 수를 1~${limits.duration}일로 입력해 주세요.`);
      return;
    }
    if (!validRanges) {
      setError('담당자별 투입일을 전체 업무 기간 안에서 지정해 주세요.');
      return;
    }
    try {
      const next = applyAssignment(board, {
        taskId: task.id,
        people,
        duration: days,
        participation,
        dateChanged,
        date,
        position,
      });
      if (
        await commit(next, `업무 배정 · ${task.title}`, {
          intent: {
            kind: 'assignment',
            taskId: task.id,
            people,
            duration: days,
            participation,
            date,
            dateChanged,
            position,
          },
        })
      )
        onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : '일정을 배치할 수 있는 날짜 범위를 확인해 주세요.');
    }
  };
  return (
    <Popover title={assigned ? '업무 배정 변경' : '업무 배정'} anchor={anchor} onClose={onClose}>
      <form className="assignment-form" onSubmit={save}>
        <strong className="assignment-task-title">{task.title}</strong>
        <AssignmentPeople board={board} people={people} setPeople={setPeople} saving={saving} />
        {!board.people.length && (
          <p className="assignment-note">
            상단 ‘담당자 관리’에서 담당자를 추가해 주세요. 업무는 배정 없이 목록에 둘 수 있습니다.
          </p>
        )}
        <label className="assignment-days">
          전체 업무 기간
          <input
            data-autofocus
            aria-label="작업 기간 (근무일)"
            type="number"
            step={1}
            min={1}
            max={limits.duration}
            required
            placeholder="예: 3"
            value={duration}
            disabled={saving}
            onChange={e => setDuration(e.target.value)}
          />
          <span>일</span>
        </label>
        {people.length > 0 && totalDays >= 1 && totalDays <= limits.duration && (
          <fieldset className="participation-fields">
            <legend>
              인원별 투입 <span>참여하는 업무일만 지정</span>
            </legend>
            <div className="participation-heading">
              <span>담당자</span>
              <span>투입 일수</span>
              <span>참여 시작</span>
            </div>
            {people.map(id => {
              const person = board.people.find(p => p.id === id)!;
              const range = rangeFor(id);
              return (
                <div className="participation-row" key={id}>
                  <span>
                    <i className="person-dot" style={{ background: person.color }} />
                    {person.name}
                  </span>
                  <label>
                    <input
                      aria-label={`${person.name} 투입 일수`}
                      type="number"
                      step={1}
                      min={1}
                      max={totalDays - range.startDay + 1}
                      value={range.days}
                      disabled={saving}
                      required
                      onChange={e => setRanges({ ...ranges, [id]: { ...range, days: e.target.value } })}
                    />
                    <span>일</span>
                  </label>
                  <select
                    aria-label={`${person.name} 참여 시작`}
                    value={range.startDay}
                    disabled={saving}
                    onChange={e => {
                      const startDay = Number(e.target.value);
                      setRanges({
                        ...ranges,
                        [id]: { startDay, days: String(Math.min(Number(range.days) || 1, totalDays - startDay + 1)) },
                      });
                    }}
                  >
                    {Array.from({ length: Math.floor(totalDays) }, (_, i) => (
                      <option key={i} value={i + 1}>
                        {i + 1}일차{previewDates[i] ? ` · ${shortDate(previewDates[i])}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
            <p className="assignment-note">
              저장 후 담당자마다 별도 막대로 표시됩니다. 각자의 막대를 움직여 날짜와 일수를 조정할 수 있습니다.
            </p>
          </fieldset>
        )}
        <details className="assignment-advanced">
          <summary>
            <CalendarDays size={13} />
            {board.allowOverlap ? '시작일 지정' : '시작일·순서 지정'} <span>선택</span>
          </summary>
          <label>
            시작일
            <input
              type="date"
              min="2000-01-01"
              max="2100-12-31"
              disabled={saving}
              value={date}
              onChange={e => {
                setDate(e.target.value);
                setDateChanged(true);
              }}
            />
          </label>
          {!board.allowOverlap && (
            <label>
              담당자 작업 순서
              <select value={position} disabled={saving} onChange={e => setPosition(e.target.value)}>
                {assigned && <option value="__keep">현재 배치 유지</option>}
                <option value="__first">맨 먼저 진행</option>
                {queue.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.title} 앞에 배치
                  </option>
                ))}
                <option value="__end">맨 뒤에 추가</option>
              </select>
            </label>
          )}
        </details>
        <p className="assignment-note">
          {board.allowOverlap
            ? '시작일을 정하면 다른 업무와 겹쳐 배정할 수 있습니다. 미지정 시 앞선 업무 뒤에 추가합니다.'
            : '시작일을 정하지 않으면 담당자의 앞선 업무 뒤에 자동으로 배정됩니다.'}
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="assignment-footer">
          {task.assigneeIds.length > 0 && (
            <UnassignButton board={board} task={task} saving={saving} commit={commit} onClose={onClose}>
              배정 해제
            </UnassignButton>
          )}
          <span className="spacer" />
          <button className="button primary" type="submit" disabled={saving || !board.people.length}>
            {saving ? '저장 중…' : assigned ? '배정 변경' : '배정하기'}
          </button>
        </div>
      </form>
    </Popover>
  );
}

function IndependentAssignmentPopover({ board, schedule, task, anchor, saving, commit, onClose }: Props) {
  const scheduled = schedule[task.id];
  const [people, setPeople] = useState(task.assigneeIds);
  const [values, setValues] = useState(() =>
    Object.fromEntries(
      task.assigneeIds.map(id => [
        id,
        { days: String(participationFor(task, id).days), date: scheduled.personDates?.[id]?.[0] ?? scheduled.start },
      ]),
    ),
  );
  const [error, setError] = useState('');
  const valueFor = (id: string) => values[id] ?? { days: '1', date: scheduled.start };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!people.length) {
      setError('배정할 담당자를 선택해 주세요.');
      return;
    }
    const inputs = people.map(personId => ({
      personId,
      days: Number(valueFor(personId).days),
      date: valueFor(personId).date,
    }));
    if (inputs.some(i => !Number.isInteger(i.days) || i.days < 1 || i.days > limits.duration || !i.date)) {
      setError(`담당자별 날짜와 1~${limits.duration}일의 투입 기간을 입력해 주세요.`);
      return;
    }
    try {
      if (
        await commit(editIndependentAssignments(board, task.id, inputs), `담당자별 배정 변경 · ${task.title}`, {
          intent: { kind: 'independent', taskId: task.id, inputs },
        })
      )
        onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '일정을 배정할 날짜를 확인해 주세요.');
    }
  };
  return (
    <Popover title="업무 배정 변경" anchor={anchor} onClose={onClose}>
      <form className="assignment-form" onSubmit={save}>
        <strong className="assignment-task-title">{task.title}</strong>
        <AssignmentPeople board={board} people={people} setPeople={setPeople} saving={saving} />
        <fieldset className="participation-fields">
          <legend>인원별 투입</legend>
          <div className="participation-heading">
            <span>담당자</span>
            <span>투입 일수</span>
            <span>참여 시작</span>
          </div>
          {people.map(id => {
            const p = board.people.find(p => p.id === id)!;
            const value = valueFor(id);
            return (
              <div className="participation-row" key={id}>
                <span>
                  <i className="person-dot" style={{ background: p.color }} />
                  {p.name}
                </span>
                <label>
                  <input
                    aria-label={`${p.name} 투입 일수`}
                    type="number"
                    step={1}
                    min={1}
                    max={limits.duration}
                    required
                    disabled={saving}
                    value={value.days}
                    onChange={e => setValues({ ...values, [id]: { ...value, days: e.target.value } })}
                  />
                  <span>일</span>
                </label>
                <input
                  aria-label={`${p.name} 참여 시작`}
                  type="date"
                  min="2000-01-01"
                  max="2100-12-31"
                  required
                  disabled={saving}
                  value={value.date}
                  onChange={e => setValues({ ...values, [id]: { ...value, date: e.target.value } })}
                />
              </div>
            );
          })}
        </fieldset>
        <p className="assignment-note">
          날짜와 일수는 담당자마다 따로 적용됩니다. 타임라인에서 각자의 막대를 직접 옮길 수도 있습니다.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="assignment-footer">
          <UnassignButton board={board} task={task} saving={saving} commit={commit} onClose={onClose}>
            전체 배정 해제
          </UnassignButton>
          <span className="spacer" />
          <button className="button primary" type="submit" disabled={saving}>
            {saving ? '저장 중…' : '배정 변경'}
          </button>
        </div>
      </form>
    </Popover>
  );
}

function AssignmentPeople({
  board,
  people,
  setPeople,
  saving,
}: {
  board: Board;
  people: string[];
  setPeople: (ids: string[]) => void;
  saving: boolean;
}) {
  return (
    <fieldset>
      <legend>
        담당자 <span>여러 명 선택 가능</span>
      </legend>
      <div className="assignment-people">
        {board.people.map(p => (
          <label key={p.id}>
            <input
              type="checkbox"
              checked={people.includes(p.id)}
              disabled={saving}
              onChange={e => setPeople(e.target.checked ? [...people, p.id] : people.filter(id => id !== p.id))}
            />
            <span className="person-dot" style={{ background: p.color }} />
            <span>{p.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function UnassignButton({
  board,
  task,
  saving,
  commit,
  onClose,
  children,
}: Pick<Props, 'board' | 'task' | 'saving' | 'commit' | 'onClose'> & { children: ReactNode }) {
  return (
    <button
      className="button danger-ghost small"
      type="button"
      disabled={saving}
      onClick={async () => {
        if (
          await commit(unassignScope(board, task.id, task.assigneeIds), `배정 해제 · ${task.title}`, {
            intent: { kind: 'unassign', taskId: task.id, people: task.assigneeIds },
          })
        )
          onClose();
      }}
    >
      <UserRoundMinus size={13} />
      {children}
    </button>
  );
}
