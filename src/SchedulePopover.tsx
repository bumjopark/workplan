import { limits } from './boardContract';
import { Minus, MoveHorizontal, Plus, UserRoundMinus, Users } from 'lucide-react';
import { Popover, type DayAnchor } from './DayPopover';
import { shortDate, type ScheduledTask, type Task } from './types';

export function SchedulePopover({
  task,
  scheduled,
  anchor,
  allowOverlap,
  personName,
  error,
  saving,
  changeDuration,
  move,
  unassign,
  reassign,
  onClose,
}: {
  task: Task;
  scheduled: ScheduledTask;
  anchor: DayAnchor;
  allowOverlap?: boolean;
  personName?: string;
  error?: string;
  saving: boolean;
  changeDuration: (offset: number) => void;
  move: () => void;
  unassign: () => void;
  reassign: () => void;
  onClose: () => void;
}) {
  const duration = task.duration ?? 1;
  return (
    <Popover title="일정 조정" anchor={anchor} onClose={onClose}>
      <div className="schedule-quick-title" title={task.title}>
        {task.title}
      </div>
      <div className="schedule-scope-name">{personName}</div>
      <div className="schedule-quick-dates">
        {shortDate(scheduled.start)} → {shortDate(scheduled.end)}
      </div>
      <div className="schedule-quick-controls">
        <button
          className="button"
          aria-label="기간 하루 줄이기"
          title="1근무일 줄이기"
          disabled={saving || duration <= 1}
          onClick={() => changeDuration(-1)}
        >
          <Minus size={18} />
        </button>
        <strong>
          {duration}
          <span>투입 근무일</span>
        </strong>
        <button
          className="button"
          aria-label="기간 하루 늘리기"
          title="1근무일 늘리기"
          disabled={saving || duration >= limits.duration}
          onClick={() => changeDuration(1)}
        >
          <Plus size={18} />
        </button>
        <span className="quick-controls-divider" />
        <button className="button quick-move" disabled={saving} onClick={move}>
          <MoveHorizontal size={16} />
          옮기기
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p className="calendar-popover-note">
        {allowOverlap
          ? '겹치기 허용 · 선택한 담당자의 일정만 이동하거나 기간을 바꿉니다.'
          : '같은 담당자의 일정과 겹치면 해당 구간을 뒤로 미룹니다. 기간을 줄여도 다른 업무를 앞당기지 않습니다.'}
      </p>
      <div className="schedule-assignment-actions">
        <button type="button" disabled={saving} onClick={reassign}>
          <Users size={13} />
          인원·투입일수
        </button>
        <button type="button" disabled={saving} onClick={unassign}>
          <UserRoundMinus size={13} />
          배정 해제
        </button>
      </div>
      <p className="calendar-popover-note">선택한 담당자의 배정만 해제합니다. 업무는 목록에 남습니다.</p>
    </Popover>
  );
}
