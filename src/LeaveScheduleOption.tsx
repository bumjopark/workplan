import { useEffect, useRef } from 'react';

export function LeaveScheduleOption({
  checked,
  mixed = false,
  disabled,
  onChange,
  compact = false,
}: {
  checked: boolean;
  mixed?: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (input.current) input.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <label className={`leave-schedule-option ${compact ? 'compact' : ''}`}>
      <input
        ref={input}
        type="checkbox"
        aria-label="휴가에 맞춰 일정 자동 조정"
        checked={checked}
        disabled={disabled}
        onChange={event => onChange(event.target.checked)}
      />
      <span>
        휴가에 맞춰 일정 자동 조정
        {!compact && (
          <small>
            {mixed
              ? '담당자별 설정이 달라요. 체크하면 선택한 사람들에게 함께 적용합니다.'
              : checked
                ? '휴가일을 건너뛰고 뒤 일정을 미룹니다.'
                : '휴가만 표시하고 배정된 일정은 유지합니다.'}
          </small>
        )}
      </span>
    </label>
  );
}
