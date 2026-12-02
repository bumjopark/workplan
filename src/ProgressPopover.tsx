import { useId, useState, type FormEvent } from 'react';
import { Popover, type DayAnchor } from './DayPopover';
import type { Commit } from './editing';
import type { Board, Task } from './types';

type Props = {
  board: Board;
  task: Task;
  anchor: DayAnchor;
  saving: boolean;
  commit: Commit;
  onClose: () => void;
};

export function ProgressPopover({ board, task, anchor, saving, commit, onClose }: Props) {
  const [value, setValue] = useState(String(task.progress ?? 0));
  const [error, setError] = useState('');
  const inputId = useId();
  const hintId = useId();

  const change = (next: string) => {
    setValue(next);
    setError('');
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const progress = Number(value);
    if (!value.trim() || !Number.isInteger(progress) || progress < 0 || progress > 100) {
      setError('0~100 사이의 정수를 입력해 주세요.');
      return;
    }
    if (progress === (task.progress ?? 0)) {
      onClose();
      return;
    }
    const next = { ...board, tasks: board.tasks.map(item => (item.id === task.id ? { ...item, progress } : item)) };
    if (await commit(next, `진행률 ${task.progress ?? 0}% → ${progress}% · ${task.title}`)) onClose();
  };

  return (
    <Popover title="진행률 수정" anchor={anchor} onClose={onClose}>
      <div className="schedule-quick-title" title={task.title}>
        {task.title}
      </div>
      <form className="progress-form" noValidate onSubmit={submit}>
        <label htmlFor={inputId}>진행률</label>
        <div className="progress-input-wrap">
          <input
            id={inputId}
            data-autofocus
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            step={1}
            required
            aria-label="진행률 (%)"
            aria-describedby={hintId}
            aria-invalid={Boolean(error)}
            value={value}
            disabled={saving}
            onFocus={event => event.currentTarget.select()}
            onChange={event => change(event.target.value)}
          />
          <span aria-hidden="true">%</span>
        </div>
        <div className="progress-presets" role="group" aria-label="진행률 빠른 선택">
          {[0, 25, 50, 75, 100].map(progress => (
            <button
              key={progress}
              type="button"
              aria-pressed={value !== '' && Number(value) === progress}
              disabled={saving}
              onClick={() => change(String(progress))}
            >
              {progress}%
            </button>
          ))}
        </div>
        <p id={hintId} className={error ? 'form-error' : 'calendar-popover-note'} role={error ? 'alert' : undefined}>
          {error || '업무 전체 기준으로 직접 입력해 주세요.'}
        </p>
        <div className="calendar-popover-footer">
          <button type="button" className="button" disabled={saving} onClick={onClose}>
            취소
          </button>
          <button type="submit" className="button primary" disabled={saving}>
            {saving ? '저장 중…' : '진행률 저장'}
          </button>
        </div>
      </form>
    </Popover>
  );
}
