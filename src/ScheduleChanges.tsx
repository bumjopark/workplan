import { useEffect, useMemo, useRef } from 'react';
import { ArrowRight, LocateFixed, X } from 'lucide-react';
import { addDays, personTaskDates, shortDate, isWeekend, type Board, type ScheduledTask } from './types';
export type ScheduleFocus = { taskId: string; personId?: string; date: string; reveal?: boolean };
export type TimelineNavigation = { token: number; target?: ScheduleFocus; position?: { left: number; top: number } };
type Schedule = Record<string, ScheduledTask>;
export function scheduleChanges(before: Board, beforeSchedule: Schedule, after: Board, afterSchedule: Schedule) {
  const oldTasks = new Map(before.tasks.map(t => [t.id, t]));
  return after.tasks.flatMap(task => {
    const old = oldTasks.get(task.id);
    const people = [...new Set([...(old?.assigneeIds ?? []), ...task.assigneeIds])].flatMap(personId => {
      const from = old ? personTaskDates(old, beforeSchedule[task.id], personId) : [],
        to = personTaskDates(task, afterSchedule[task.id], personId);
      if (from.length === to.length && from.every((d, i) => d === to[i])) return [];
      return [
        {
          personId,
          name:
            after.people.find(p => p.id === personId)?.name ??
            before.people.find(p => p.id === personId)?.name ??
            '제거된 담당자',
          from,
          to,
        },
      ];
    });
    return people.length ? [{ taskId: task.id, title: task.title, people }] : [];
  });
}
export function dateRuns(dates: string[]) {
  const runs: { start: string; end: string; days: number }[] = [];
  for (const date of dates) {
    const previous = runs.at(-1);
    let next = previous ? addDays(previous.end, 1) : '';
    while (next && isWeekend(next)) next = addDays(next, 1);
    if (previous && next === date) {
      previous.end = date;
      previous.days++;
    } else runs.push({ start: date, end: date, days: 1 });
  }
  return runs;
}
export function ScheduleChangeList({
  before,
  beforeSchedule,
  after,
  afterSchedule,
  jump,
}: {
  before: Board;
  beforeSchedule: Schedule;
  after: Board;
  afterSchedule: Schedule;
  jump?: (target: ScheduleFocus) => void;
}) {
  const changes = useMemo(
    () => scheduleChanges(before, beforeSchedule, after, afterSchedule),
    [before, beforeSchedule, after, afterSchedule],
  );
  return (
    <div className="schedule-change-list">
      {!changes.length && <p>배정된 일정 날짜는 바뀌지 않습니다.</p>}
      {changes.map(change => (
        <section key={change.taskId}>
          <strong>{change.title}</strong>
          {change.people.map(p => (
            <div className="schedule-change-person" key={p.personId}>
              <span>
                {p.name} · {p.to.length}일
              </span>
              <div className="schedule-change-dates">
                <div aria-label={`${p.name} 변경 전`}>
                  <small>변경 전 · {p.from.length}일</small>
                  {p.from.length ? (
                    dateRuns(p.from).map(r => (
                      <span key={r.start}>
                        {shortDate(r.start)}
                        {r.start !== r.end && `~${shortDate(r.end)}`} ({r.days}일)
                      </span>
                    ))
                  ) : (
                    <span>미배정</span>
                  )}
                </div>
                <ArrowRight size={14} />
                <div aria-label={`${p.name} 변경 후`}>
                  <small>변경 후 · {p.to.length}일</small>
                  {p.to.length ? (
                    dateRuns(p.to).map(r =>
                      jump ? (
                        <button
                          type="button"
                          key={r.start}
                          onClick={() =>
                            jump({ taskId: change.taskId, personId: p.personId, date: r.start, reveal: true })
                          }
                          aria-label={`${change.title} ${p.name} ${r.start} 일정으로 이동`}
                        >
                          <LocateFixed size={11} />
                          {shortDate(r.start)}
                          {r.start !== r.end && `~${shortDate(r.end)}`} ({r.days}일)
                        </button>
                      ) : (
                        <span key={r.start}>
                          {shortDate(r.start)}
                          {r.start !== r.end && `~${shortDate(r.end)}`} ({r.days}일)
                        </span>
                      ),
                    )
                  ) : (
                    <span>배정 해제</span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
export function ScheduleChangesPanel({
  onClose,
  ...props
}: Parameters<typeof ScheduleChangeList>[0] & { onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        close.current();
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <section ref={panel} className="schedule-changes-panel" aria-label="변경되는 업무 목록">
      <div className="schedule-changes-heading">
        <strong>변경되는 업무</strong>
        <button className="icon-button" type="button" aria-label="변경 목록 닫기" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <p>변경 후 날짜를 누르면 해당 막대로 이동합니다.</p>
      <ScheduleChangeList {...props} />
    </section>
  );
}
