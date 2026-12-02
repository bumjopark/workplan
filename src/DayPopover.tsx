import { LeaveScheduleOption } from './LeaveScheduleOption';
import type { Commit } from './editing';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BriefcaseBusiness, Check, Coffee, Moon, X } from 'lucide-react';
import { withVacationDay } from './calendar';
import { shortDate, weekdayName, type Board, type Leave } from './types';

export type DayAnchor = { x: number; y: number; top: number };
type Props = { board: Board; date: string; anchor: DayAnchor; saving: boolean; onClose: () => void; commit: Commit };

export function Popover({
  title,
  anchor,
  children,
  onClose,
}: {
  title: string;
  anchor: DayAnchor;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [position, setPosition] = useState<{ left: number; top: number; maxHeight?: number }>({
    left: 10,
    top: anchor.y + 6,
  });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    const element = ref.current!;
    const place = () => {
      const rect = element.getBoundingClientRect();
      const bottom =
        document.querySelector('.tutorial-card[data-placement="docked"]')?.getBoundingClientRect().top ??
        window.innerHeight;
      const availableBelow = bottom - anchor.y - 16;
      const minimumTop =
        document.querySelector('.demo-tutorial-bar[data-active=true]')?.getBoundingClientRect().bottom ?? 0;
      const top = Math.max(
        minimumTop + 10,
        Math.min(
          bottom - 90,
          availableBelow >= rect.height ? anchor.y + 6 : Math.max(10, anchor.top - rect.height - 6),
        ),
      );
      setPosition({
        left: Math.max(10, Math.min(anchor.x, window.innerWidth - rect.width - 10)),
        top,
        maxHeight: Math.max(80, bottom - top - 10),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    // A guide can switch from a floating card to a bottom dock after the
    // popover opens. Recompute its available height before the dock hides Save.
    for (const guide of document.querySelectorAll('.tutorial-card, .demo-tutorial-bar')) observer.observe(guide);
    const focusable = () =>
      Array.from(
        element.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
        ),
      );
    (element.querySelector<HTMLElement>('[data-autofocus]') ?? focusable()[0])?.focus({ preventScroll: true });
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key === 'Tab') {
        const elements = focusable();
        if (e.shiftKey && document.activeElement === elements[0]) {
          e.preventDefault();
          elements.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === elements.at(-1)) {
          e.preventDefault();
          elements[0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown);
    const resized = () => place();
    window.addEventListener('resize', resized);
    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', keydown);
      window.removeEventListener('resize', resized);
      previous?.focus({ preventScroll: true });
    };
  }, [anchor]);
  return createPortal(
    <div className="calendar-popover-layer">
      <div className="calendar-popover-dismiss" onClick={onClose} />
      <div
        ref={ref}
        className="calendar-popover"
        style={{ ...position, overflowY: position.maxHeight ? 'auto' : undefined }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="calendar-popover-heading">
          <strong>{title}</strong>
          <button className="icon-button" aria-label="닫기" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function DayKindPopover({ board, date, anchor, saving, commit, onClose }: Props) {
  const holiday = board.holidays.find(h => h.date === date);
  const [name, setName] = useState(holiday?.name ?? '');
  const save = async (isHoliday: boolean) => {
    const holidays = board.holidays.filter(h => h.date !== date);
    if (isHoliday) holidays.push({ date, name: name.trim() || '휴일' });
    if (await commit({ ...board, holidays }, `${shortDate(date)} ${isHoliday ? '휴일' : '업무일'} 지정`)) onClose();
  };
  return (
    <Popover title={`${shortDate(date)} (${weekdayName(date)})`} anchor={anchor} onClose={onClose}>
      <div className="day-kind-options">
        <button
          className={!holiday ? 'selected' : ''}
          disabled={saving}
          onClick={() => (holiday ? void save(false) : onClose())}
        >
          <BriefcaseBusiness size={17} />
          <span>
            업무일<small>일정을 배정할 수 있어요</small>
          </span>
          {!holiday && <Check size={14} />}
        </button>
        <button className={holiday ? 'selected' : ''} disabled={saving} onClick={() => void save(true)}>
          <Moon size={17} />
          <span>
            휴일<small>이 날은 모든 담당자가 쉬어요</small>
          </span>
          {holiday && <Check size={14} />}
        </button>
      </div>
      <label className="holiday-name-input">
        휴일 이름 <span>선택</span>
        <input
          aria-label="휴일 이름"
          maxLength={80}
          placeholder="공휴일, 회사 휴무 등"
          readOnly={saving}
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void save(true);
            }
          }}
        />
      </label>
      <p className="calendar-popover-note">{board.name}의 모든 업무에 반영됩니다.</p>
    </Popover>
  );
}

export function VacationPopover({
  board,
  date,
  anchor,
  saving,
  commit,
  onClose,
  editLeave,
}: Props & { editLeave: (leave: Leave) => void }) {
  const [selected, setSelected] = useState(() =>
    board.people
      .filter(p => board.leaves.some(l => l.personId === p.id && l.start <= date && l.end >= date))
      .map(p => p.id),
  );
  const [rescheduling, setRescheduling] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      board.leaves.filter(l => l.start <= date && date <= l.end).map(l => [l.personId, l.reschedule !== false]),
    ),
  );
  const [defaultReschedule, setDefaultReschedule] = useState<boolean>();
  const choices = selected.map(id => rescheduling[id] ?? defaultReschedule ?? true);
  const checked = choices.length ? choices.every(Boolean) : (defaultReschedule ?? true);
  const mixed = choices.some(Boolean) && choices.some(value => !value);
  const isHoliday = board.holidays.some(h => h.date === date);
  return (
    <Popover title={`${shortDate(date)} 휴가`} anchor={anchor} onClose={onClose}>
      <p className="calendar-popover-note">이 날 하루 쉬는 담당자를 선택하세요.</p>
      <div className="vacation-person-options">
        {board.people.map(p => (
          <label key={p.id}>
            <input
              type="checkbox"
              aria-label={p.name}
              checked={selected.includes(p.id)}
              disabled={saving || isHoliday}
              onChange={e => {
                setSelected(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id));
                if (e.target.checked && defaultReschedule !== undefined)
                  setRescheduling({ ...rescheduling, [p.id]: defaultReschedule });
              }}
            />
            <span className="avatar" style={{ background: p.color + '20', color: p.color }}>
              {p.name.slice(-2)}
            </span>
            <span>{p.name}</span>
            <Coffee size={14} />
          </label>
        ))}
      </div>
      {!board.people.length && (
        <p className="calendar-popover-note">상단 ‘담당자 관리’에서 담당자를 먼저 추가해 주세요.</p>
      )}
      {isHoliday && <p className="calendar-popover-note">공통 휴일에는 휴가를 등록하지 않습니다.</p>}
      {board.reservedTimes?.some(r => r.start <= date && date <= r.end) && (
        <p className="calendar-popover-note">
          비워 둔 담당자:{' '}
          {board.people
            .filter(p => board.reservedTimes?.some(r => r.personId === p.id && r.start <= date && date <= r.end))
            .map(p => p.name)
            .join(', ')}
        </p>
      )}
      {board.leaves.some(l => l.start <= date && date <= l.end) && (
        <div className="vacation-periods">
          <span>등록된 휴가 구간</span>
          {board.leaves
            .filter(l => l.start <= date && date <= l.end)
            .map(l => (
              <button
                type="button"
                key={l.id}
                disabled={saving}
                aria-label={`${board.people.find(p => p.id === l.personId)?.name} ${l.start}~${l.end} 휴가 구간 수정`}
                onClick={() => editLeave(l)}
              >
                <strong>
                  {board.people.find(p => p.id === l.personId)?.name} · {l.label}
                </strong>
                <span>
                  {shortDate(l.start)} → {shortDate(l.end)} · {l.reschedule === false ? '일정 유지 · ' : ''}수정
                </span>
              </button>
            ))}
        </div>
      )}
      <LeaveScheduleOption
        checked={checked}
        mixed={mixed}
        disabled={saving || isHoliday}
        onChange={value => {
          setDefaultReschedule(value);
          setRescheduling({ ...rescheduling, ...Object.fromEntries(selected.map(id => [id, value])) });
        }}
      />
      <div className="calendar-popover-footer">
        <span>{selected.length}명 선택</span>
        <button
          className="button primary"
          disabled={saving || isHoliday || !board.people.length}
          onClick={async () => {
            if (
              await commit(
                withVacationDay(
                  board,
                  date,
                  selected,
                  Object.fromEntries(selected.map(id => [id, rescheduling[id] ?? defaultReschedule ?? true])),
                ),
                `${shortDate(date)} 휴가 ${selected.length}명 설정`,
                {
                  intent: {
                    kind: 'vacation-day',
                    date,
                    people: selected,
                    rescheduling: Object.fromEntries(
                      selected.map(id => [id, rescheduling[id] ?? defaultReschedule ?? true]),
                    ),
                  },
                },
              )
            )
              onClose();
          }}
        >
          {saving ? '저장 중…' : '적용'}
        </button>
      </div>
    </Popover>
  );
}
