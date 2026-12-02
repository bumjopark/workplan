import { useDateNavigation } from './useDateNavigation';
import { useRowReorder } from './useRowReorder';
import {
  childBlock,
  statusColors,
  statusLabels,
  taskTree,
  taskRollups,
  taskCollapseKey,
  type TaskStatus,
} from './taskHierarchy';
import { isWorkday, milestoneMessages, milestoneOffDay } from './milestones';
import { InlineCell } from './InlineCell';
import { durationProblem, simpleAssignment } from './inlineEdits';
import { limits } from './boardContract';
import { useMilestoneDrag } from './useMilestoneDrag';
import { HierarchyNotice } from './HierarchyNotice';
import { LeaveForm } from './Forms';
import { ScheduleChangesPanel, type ScheduleFocus, type TimelineNavigation } from './ScheduleChanges';
import type { ViewPosition } from './viewPreferences';
import type { Commit } from './editing';
import { useInlineEditor } from './inlineEditing';
import { usePersonAdjustment, type PersonAdjustmentRequest, type AdjustmentDraft } from './usePersonAdjustment';
import { PersonAdjustmentControls } from './PersonAdjustmentControls';
import { PersonScheduleDialog } from './PersonScheduleDialog';
import { absenceProjection } from './timelineProjection';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Coffee,
  Diamond,
  Folder,
  GripVertical,
  ListFilter,
  LocateFixed,
  TriangleAlert,
  MoveHorizontal,
  Plus,
  X,
} from 'lucide-react';
import { SchedulePopover } from './SchedulePopover';
import { timelineDays, timelineEnd } from './calendar';
import { timelineScale, timelineHeadings } from './timelineScale';
import './timelineScale.css';
import { reservationInterruptsWork, taskBars } from './taskBars';
import { scopeSchedule, scopeTask } from './scheduling';
import { useScheduleDrag } from './useScheduleDrag';
import { useRangeSelection, type RangeSelection } from './useRangeSelection';
import type { DayAnchor } from './DayPopover';
import {
  loadSuffix,
  participationLabel,
  personTaskDates,
  day,
  shortDate,
  today,
  weekdayName,
  personNames,
  type Board,
  type ScheduledTask,
  type Task,
} from './types';

type Props = {
  barColor?: 'person' | 'status';
  displayed: boolean;
  onAdjustmentChange?: (draft: AdjustmentDraft | null) => void;
  visibleDates: (start: string, end: string) => void;
  reorderEnabled?: boolean;
  readOnly?: boolean;
  editProgress: (task: Task, anchor: DayAnchor) => void;
  initialPosition: ViewPosition;
  recordPosition: (position: ViewPosition) => void;
  navigation: TimelineNavigation | null;
  jumpToTask: (target: ScheduleFocus) => void;
  personAdjustment?: PersonAdjustmentRequest;
  closePersonAdjustment: (saved?: boolean) => void;
  rangeAssign: (task: Task, range: RangeSelection, anchor: DayAnchor) => void;
  selectedRange?: RangeSelection;
  assign: (task: Task, anchor: DayAnchor) => void;
  commit: Commit;
  saving: boolean;
  lock: (busy: boolean) => void;
  board: Board;
  schedule: Record<string, ScheduledTask>;
  tasks: Task[];
  start: string;
  zoom: number;
  groupBy: 'category' | 'person';
  collapsed: Set<string>;
  toggle: (id: string) => void;
  edit: (task: Task) => void;
  add: (categoryId?: string, parentId?: string) => void;
  scrollToToday: number;
  editDay: (date: string, anchor: DayAnchor) => void;
  editVacation: (date: string, anchor: DayAnchor) => void;
};

export function Timeline({
  barColor = 'person',
  displayed,
  visibleDates,
  onAdjustmentChange,
  reorderEnabled = true,
  readOnly = false,
  editProgress,
  initialPosition,
  recordPosition,
  navigation,
  jumpToTask,
  personAdjustment,
  closePersonAdjustment,
  rangeAssign,
  selectedRange,
  board,
  schedule: savedSchedule,
  tasks,
  start,
  zoom,
  groupBy,
  collapsed,
  toggle,
  edit,
  assign,
  add,
  scrollToToday,
  editDay,
  editVacation,
  commit,
  saving,
  lock,
}: Props) {
  const scale = timelineScale(zoom);
  const coarse = scale.unit !== 'day';
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastVisiblePosition = useRef(initialPosition);
  const wasDisplayed = useRef(displayed);
  const drag = useScheduleDrag({
    board,
    schedule: savedSchedule,
    zoom,
    container: scrollRef,
    saving: saving || readOnly || coarse,
    commit,
    lock,
  });
  const quickTask = board.tasks.find(t => t.id === drag.quick?.id);
  const selectedTask = quickTask && drag.quick ? scopeTask(quickTask, drag.quick.personIds) : undefined;
  const selectedSchedule =
    quickTask && drag.quick && savedSchedule[quickTask.id]
      ? scopeSchedule(quickTask, savedSchedule[quickTask.id], drag.quick.personIds)
      : undefined;
  const movingTask = board.tasks.find(t => t.id === drag.armed);
  const movingSchedule =
    movingTask && drag.preview
      ? scopeSchedule(movingTask, drag.preview.schedule[movingTask.id], drag.armedPeople)
      : undefined;
  const [tooltip, setTooltip] = useState<{
    task: Task;
    people: string[];
    days: number;
    start: string;
    end: string;
    x: number;
    y: number;
  } | null>(null);
  const [currentDate, setCurrentDate] = useState(today);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      setCurrentDate(today());
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      clearTimeout(timer);
      timer = setTimeout(refresh, midnight.getTime() - Date.now() + 50);
    };
    const visible = () => {
      if (!document.hidden) refresh();
    };
    refresh();
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  const days = useMemo(() => timelineDays(start, currentDate, scale.months), [start, currentDate, scale.months]);
  const adjust = usePersonAdjustment({
    request: personAdjustment,
    board,
    schedule: savedSchedule,
    days,
    zoom,
    container: scrollRef,
    saving,
    commit,
    close: closePersonAdjustment,
  });
  useEffect(() => {
    onAdjustmentChange?.(adjust.active ? adjust.draft : null);
  }, [adjust.active, adjust.draft, onAdjustmentChange]);
  const schedule = (adjust.active ? adjust.preview?.schedule : undefined) ?? drag.preview?.schedule ?? savedSchedule;
  const visualBoard = (adjust.active ? adjust.preview?.board : undefined) ?? board;
  const tree = useMemo(() => taskTree(visualBoard), [visualBoard]);
  const treeById = useMemo(() => new Map(tree.map(row => [row.task.id, row])), [tree]);
  const rollups = useMemo(() => taskRollups(visualBoard, schedule), [visualBoard, schedule]);
  const changedIds = (adjust.active ? adjust.preview?.changedIds : undefined) ?? drag.preview?.changedIds;
  const reorder = useRowReorder({
    board,
    container: scrollRef,
    disabled:
      !reorderEnabled || readOnly || saving || adjust.active || Boolean(drag.armed || drag.quick || drag.preview),
    commit,
    lock,
  });
  const range = useRangeSelection({
    board,
    days,
    zoom,
    container: scrollRef,
    disabled:
      coarse || Boolean(reorder.drag) || readOnly || saving || adjust.active || Boolean(drag.armed || drag.quick),
    lock,
    select: rangeAssign,
  });
  const activeRange = range.selection ?? selectedRange;
  const milestoneDrag = useMilestoneDrag({
    board,
    days,
    zoom,
    disabled:
      coarse ||
      readOnly ||
      saving ||
      adjust.active ||
      Boolean(reorder.drag || drag.armed || drag.quick || range.selection),
    commit,
    lock,
  });
  const wasAdjusting = useRef(false);
  useEffect(() => {
    const element = scrollRef.current;
    if (wasAdjusting.current && !adjust.active && element)
      recordPosition({ left: element.scrollLeft, top: element.scrollTop });
    wasAdjusting.current = adjust.active;
  }, [adjust.active, recordPosition]);
  const headings = useMemo(() => timelineHeadings(days, zoom), [days, zoom]);
  const dayIndexes = useMemo(() => new Map(days.map((date, index) => [date, index])), [days]);
  const todayIndex = days.indexOf(currentDate);
  const width = days.length * zoom;
  const holidays = useMemo(() => new Map(board.holidays.map(h => [h.date, h.name])), [board.holidays]);
  const dateNavigation = useDateNavigation({ days, holidays, currentDate, container: scrollRef });
  const peopleById = useMemo(() => new Map(board.people.map(p => [p.id, p])), [board.people]);
  const todayRequest = useRef(scrollToToday);
  const previousStart = useRef<string | null>(null);
  const [located, setLocated] = useState<ScheduleFocus | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  useEffect(() => setChangesOpen(false), [personAdjustment, adjust.draft.mode, adjust.direct]);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (previousStart.current === null) element.scrollTo(initialPosition);
    else if (previousStart.current !== start) element.scrollTo({ left: 0 });
    previousStart.current = start;
  }, [start, initialPosition]);
  useLayoutEffect(() => {
    // Firefox resets a scroll container when its ancestor is hidden. Keep the
    // last visible position; hidden scroll/resize events must not replace it.
    if (displayed && !wasDisplayed.current) scrollRef.current?.scrollTo(lastVisiblePosition.current);
    wasDisplayed.current = displayed;
  }, [displayed]);
  const reportVisibleDates = useCallback(() => {
    const element = scrollRef.current;
    if (!element?.clientWidth) return;
    // Clip full-height calendar highlights behind the frozen information column,
    // including the empty area below the last task.
    element.style.setProperty('--timeline-scroll-left', `${element.scrollLeft}px`);
    const info = element.querySelector('.sticky-info')?.getBoundingClientRect().width ?? 0;
    const first = Math.min(days.length - 1, Math.max(0, Math.floor(element.scrollLeft / zoom)));
    const last = Math.min(
      days.length - 1,
      Math.max(first, Math.ceil((element.scrollLeft + element.clientWidth - info) / zoom) - 1),
    );
    visibleDates(days[first], days[last]);
  }, [days, zoom, visibleDates]);
  useLayoutEffect(() => {
    reportVisibleDates();
    const observer = new ResizeObserver(reportVisibleDates);
    const element = scrollRef.current;
    if (element) {
      observer.observe(element);
      const info = element.querySelector('.sticky-info');
      if (info) observer.observe(info);
    }
    return () => observer.disconnect();
  }, [reportVisibleDates]);
  const navigated = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !navigation || navigated.current === navigation.token) return;
    if (navigation.position) {
      element.scrollTo(navigation.position);
      navigated.current = navigation.token;
      return;
    }
    const target = navigation.target,
      index = target && dayIndexes.get(target.date);
    if (!target || index === undefined) return;
    const row = [...element.querySelectorAll<HTMLElement>('.task-row')].find(
      row =>
        row.dataset.taskId === target.taskId &&
        (!target.personId || groupBy !== 'person' || row.dataset.groupPerson === target.personId),
    );
    if (!row) return;
    const rect = element.getBoundingClientRect(),
      rowRect = row.getBoundingClientRect();
    const headerHeight = element.querySelector('.sheet-header')?.getBoundingClientRect().height ?? 69;
    const top =
      rowRect.top < rect.top + headerHeight || rowRect.bottom > rect.bottom - 24
        ? element.scrollTop + rowRect.top - rect.top - headerHeight - 35
        : element.scrollTop;
    element.scrollTo({ left: Math.max(0, index * zoom - zoom), top: Math.max(0, top) });
    navigated.current = navigation.token;
    setLocated(target);
  }, [navigation, dayIndexes, zoom, tasks, collapsed, groupBy]);
  useEffect(() => {
    if (!located) return;
    const timer = setTimeout(() => setLocated(null), 2400);
    return () => clearTimeout(timer);
  }, [located]);
  useEffect(() => {
    if (scrollToToday === todayRequest.current) return;
    todayRequest.current = scrollToToday;
    if (scrollToToday && scrollRef.current)
      scrollRef.current.scrollTo({ left: Math.max(0, todayIndex * zoom - 100), behavior: 'smooth' });
  }, [scrollToToday, todayIndex, zoom]);
  const groups =
    groupBy === 'category'
      ? board.categories.map(c => ({
          ...c,
          color: undefined as string | undefined,
          tasks: tree
            .filter(
              row =>
                row.task.categoryId === c.id &&
                tasks.some(t => t.id === row.task.id) &&
                !row.ancestors.some(id => collapsed.has(taskCollapseKey(id))),
            )
            .map(row => row.task),
        }))
      : [
          ...board.people.map(p => ({ ...p, tasks: tasks.filter(t => t.assigneeIds.includes(p.id)) })),
          ...(tasks.some(t => !t.assigneeIds.length && !rollups.has(t.id) && !t.milestone)
            ? [
                {
                  id: '__unassigned',
                  name: '미배정',
                  color: undefined,
                  tasks: tasks.filter(t => !t.assigneeIds.length && !rollups.has(t.id) && !t.milestone),
                },
              ]
            : []),
          ...(tasks.some(t => t.milestone)
            ? [{ id: '__milestones', name: '마일스톤', color: undefined, tasks: tasks.filter(t => t.milestone) }]
            : []),
        ];
  const trackStyle = { width, '--day-width': `${zoom}px` } as CSSProperties;
  const backgrounds = (
    <>
      {todayIndex >= 0 && !holidays.has(currentDate) && (
        <div className="today-column" style={{ left: todayIndex * zoom, width: zoom }} />
      )}
    </>
  );
  const absence = useMemo(
    () => absenceProjection(days, visualBoard),
    [days, visualBoard.people, visualBoard.leaves, visualBoard.reservedTimes],
  );
  const vacationPeople = absence.vacations,
    reservedPeople = absence.reservations;
  const vacationHeight = Math.max(
    42,
    Math.min(3, Math.max(0, ...vacationPeople.map((p, i) => p.length + reservedPeople[i].length))) * 20 + 10,
  );
  const inlineEditor = useInlineEditor();
  const cellsBlocked =
    (saving && !inlineEditor.active) ||
    adjust.active ||
    Boolean(drag.armed || drag.quick || drag.preview || range.selection || reorder.drag);
  const anchor = (element: HTMLElement): DayAnchor => {
    const r = element.getBoundingClientRect();
    return { x: Math.max(r.left, scrollRef.current?.getBoundingClientRect().left ?? 0), y: r.bottom, top: r.top };
  };
  return (
    <>
      {!adjust.active && (
        <button type="button" className="timeline-skip" onClick={dateNavigation.skipToTasks}>
          업무 목록으로 건너뛰기
        </button>
      )}
      {reorder.drag && (
        <div className="reorder-instruction" role="status">
          <GripVertical size={18} />
          <span>
            {reorder.notice?.text ?? reorder.drag.item.name}
            <small>
              {reorder.drag.keyboard
                ? '↑↓로 위치 선택 · → 하위로 넣기 · ← 빼기 · Enter로 놓기 · Esc 취소'
                : '위아래로 순서 이동 · 오른쪽으로 하위에 넣기 · 왼쪽으로 빼기 · Esc 취소'}
            </small>
          </span>
          <button className="icon-button" aria-label="순서 이동 취소" onClick={reorder.cancel}>
            <X size={15} />
          </button>
        </div>
      )}
      {reorder.drag && reorder.notice && (
        <HierarchyNotice
          text={reorder.notice.text}
          warning={reorder.notice.warning}
          targetId={reorder.drag.target}
          container={scrollRef}
        />
      )}
      <PersonAdjustmentControls adjust={adjust} saving={saving} showChanges={() => setChangesOpen(true)} />
      <div
        onPointerDownCapture={adjust.pointerDown}
        onClickCapture={e => {
          if (!adjust.active || (e.target as HTMLElement).closest('.group-toggle, .task-jump')) return;
          const target = (e.target as HTMLElement).closest<HTMLElement>('[data-date]');
          if (target && e.detail === 0) adjust.choose(target.dataset.date!);
          e.preventDefault();
          e.stopPropagation();
        }}
        data-range-start={start}
        data-range-end={timelineEnd(start, currentDate, scale.months)}
        data-day-count={days.length}
        data-scale={scale.unit}
        className={`timeline ${coarse ? 'coarse-scale' : ''} ${adjust.active ? 'person-adjusting' : ''} ${drag.armed ? 'move-mode' : ''} ${drag.preview ? 'is-dragging' : ''} ${range.selection ? 'is-selecting-range' : ''} ${reorder.drag ? 'is-reordering' : ''}`}
        ref={scrollRef}
        onScroll={e => {
          reportVisibleDates();
          setTooltip(null);
          if (displayed && e.currentTarget.clientWidth && !adjust.active) {
            const position = { left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop };
            lastVisiblePosition.current = position;
            recordPosition(position);
          }
        }}
      >
        <div className="sheet" style={{ width: `calc(var(--info-width) + ${width}px)` }}>
          <div className="closed-day-columns" style={{ width }}>
            {adjust.active && adjust.selection && (adjust.selection.count > 0 || adjust.draft.mode === 'shift') && (
              <div
                className={`person-selection-column ${adjust.preview?.error ? 'invalid-selection' : ''}`}
                data-start={adjust.draft.start}
                data-end={adjust.draft.end}
                style={{ left: adjust.selection.first * zoom, width: adjust.selection.count * zoom }}
              />
            )}
            {days.map((d, i) =>
              holidays.has(d) ? (
                <div className="closed-day-column" data-date={d} key={d} style={{ left: i * zoom, width: zoom }} />
              ) : null,
            )}
          </div>
          <div className="sheet-header">
            <div className="task-header sticky-info">
              <div className="heading-label">
                <ListFilter size={14} />
                업무 <span>{tasks.length}</span>
              </div>
              <div className="task-assignee-heading">담당자</div>
              <div className="task-duration-heading">기간</div>
              <div className="task-date-heading">일정</div>
              <div className="task-progress-heading">진행률</div>
            </div>
            <div className="date-header" style={trackStyle}>
              <div className="months">
                {headings.top.map(m => (
                  <div key={m.key} data-period-key={m.key} style={{ width: m.count * zoom }}>
                    {m.label}
                  </div>
                ))}
              </div>
              {coarse ? (
                <div className="periods" aria-label="기간 눈금">
                  {headings.bottom.map(period => (
                    <div
                      key={period.key}
                      data-period-key={period.key}
                      data-start={period.start}
                      data-end={period.end}
                      aria-label={period.label}
                      title={`${period.label} · ${period.start} ~ ${period.end}`}
                      style={{ width: period.count * zoom }}
                    >
                      <span>{scale.unit === 'week' ? period.label : period.label.replace(/^\d+년 /, '')}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  className="days"
                  data-calendar-row="days"
                  role="toolbar"
                  aria-label="업무일 날짜 · 좌우 방향키로 이동, 아래로 휴가 행"
                >
                  {days.map(d => (
                    <button
                      {...dateNavigation.button('days', d)}
                      disabled={readOnly}
                      type="button"
                      data-date={d}
                      key={d}
                      aria-label={
                        adjust.active
                          ? `${d} ${adjust.draft.mode === 'leave' ? '휴가 날짜 선택' : adjust.draft.mode === 'reserve' ? '비워 두기 날짜 선택' : '미루기 기준·목표 날짜 선택'}`
                          : `${d} ${holidays.has(d) ? '휴일' : '업무일'} 설정`
                      }
                      onClick={e => editDay(d, anchor(e.currentTarget))}
                      className={`day ${adjust.active && adjust.selection && dayIndexes.get(d)! >= adjust.selection.first && dayIndexes.get(d)! < adjust.selection.first + adjust.selection.count ? 'is-person-selected' : ''} ${d === currentDate ? 'is-today' : ''} ${day(d).getDay() === 1 ? 'week-start' : ''} ${holidays.has(d) ? 'is-holiday' : ''}`}
                      style={{ width: zoom }}
                      title={
                        adjust.active
                          ? `${d} · ${adjust.draft.mode === 'leave' ? '드래그하여 휴가 구간 선택' : adjust.draft.mode === 'reserve' ? '드래그하여 비워 둘 구간 선택' : '기준 날짜·목표 날짜 선택'}`
                          : `${d} · ${holidays.get(d) || '업무일'} · 클릭하여 변경`
                      }
                    >
                      <span>{weekdayName(d)}</span>
                      <strong>{day(d).getDate()}</strong>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {!coarse && (
            <div className="vacation-row" style={{ height: vacationHeight }}>
              <div className="vacation-label sticky-info">
                <Coffee size={15} />
                <strong>{visualBoard.reservedTimes?.length ? '휴가 · 비워두기' : '휴가'}</strong>
                <span>날짜 칸을 눌러 담당자 선택</span>
              </div>
              <div
                className="vacation-track"
                data-calendar-row="vacations"
                role="toolbar"
                aria-label="휴가 날짜 · 좌우 방향키로 이동, 위로 업무일 행"
                style={trackStyle}
              >
                {backgrounds}
                {days.map((d, i) => {
                  const people = vacationPeople[i];
                  const chips = [
                    ...people.map(p => ({ ...p, reserved: false })),
                    ...reservedPeople[i].map(p => ({ ...p, reserved: true })),
                  ];
                  return (
                    <button
                      {...dateNavigation.button('vacations', d)}
                      type="button"
                      key={d}
                      data-date={d}
                      aria-label={`${d} 휴가 ${people.length ? people.map(p => p.name).join(', ') : '등록'}${reservedPeople[i].length ? ' · 비워두기 ' + reservedPeople[i].map(p => p.name).join(', ') : ''}`}
                      disabled={readOnly || holidays.has(d)}
                      title={
                        holidays.has(d)
                          ? `${holidays.get(d)} · 모두 쉬는 날`
                          : chips.length
                            ? chips
                                .map(
                                  p =>
                                    `${p.name} · ${p.reserved ? '비워두기' : absence.blockingVacations[i].has(p.id) ? '휴가 · 일정 조정' : '휴가 · 일정 유지'}`,
                                )
                                .join(', ')
                            : '휴가 담당자 선택'
                      }
                      className={`vacation-day ${holidays.has(d) ? 'is-holiday' : ''}`}
                      style={{ left: i * zoom, width: zoom }}
                      onClick={e => editVacation(d, anchor(e.currentTarget))}
                    >
                      {chips.slice(0, chips.length > 3 ? 2 : 3).map(p => (
                        <span
                          className={`vacation-chip ${p.reserved ? 'reserved-chip' : ''}`}
                          key={`${p.id}-${p.reserved}`}
                          style={
                            p.reserved
                              ? { color: p.color, borderColor: p.color }
                              : { background: p.color, color: '#fff' }
                          }
                        >
                          {p.name}
                          {p.reserved ? ' · 비움' : ''}
                        </span>
                      ))}
                      {chips.length > 3 && <span className="vacation-overflow">+{chips.length - 2}명</span>}
                      {!chips.length && !holidays.has(d) && <Plus className="vacation-cell-plus" size={13} />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {groups
            .filter(g => g.tasks.length || tasks.length === board.tasks.length)
            .map(group => {
              const isCollapsed = collapsed.has(group.id);
              return (
                <div
                  className={`task-group${reorder.marker('category', group.id)}`}
                  key={group.id}
                  data-category-id={group.id}
                >
                  <div className="group-row">
                    <div className="group-label sticky-info">
                      {!readOnly && groupBy === 'category' && (
                        <button
                          className="reorder-handle"
                          {...reorder.handle({ kind: 'category', id: group.id, name: group.name })}
                        >
                          <GripVertical size={15} />
                        </button>
                      )}
                      <button className="group-toggle" onClick={() => toggle(group.id)} aria-expanded={!isCollapsed}>
                        {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                        {group.color ? (
                          <span className="person-dot" style={{ background: group.color }} />
                        ) : (
                          <Folder size={14} />
                        )}
                        {groupBy === 'category' && (
                          <span className="task-wbs-number" aria-hidden="true">
                            {board.categories.findIndex(c => c.id === group.id) + 1}
                          </span>
                        )}
                        <strong>{group.name}</strong>
                        <span className="count">
                          {groupBy === 'category'
                            ? tasks.filter(t => t.categoryId === group.id).length
                            : group.tasks.length}
                        </span>
                      </button>
                      {!readOnly && (
                        <button
                          className="icon-button group-add"
                          title={`${group.name}에 업무 추가`}
                          aria-label={`${group.name}에 업무 추가`}
                          onClick={() => add(groupBy === 'category' ? group.id : undefined)}
                        >
                          <Plus size={14} />
                        </button>
                      )}
                    </div>
                    <div className="group-track" style={trackStyle}>
                      {backgrounds}
                    </div>
                  </div>
                  {!isCollapsed &&
                    group.tasks.map(task => {
                      const row = treeById.get(task.id)!;
                      const rollup = rollups.get(task.id);
                      const leafSchedule = schedule[task.id] ?? savedSchedule[task.id];
                      const scheduled = rollup
                        ? rollup.start && rollup.end
                          ? { start: rollup.start, end: rollup.end, dates: rollup.dates }
                          : undefined
                        : leafSchedule;
                      const progress = rollup ? rollup.progress : (task.progress ?? 0);
                      const people = task.assigneeIds.map(id => peopleById.get(id)!);
                      const personId = groupBy === 'person' ? group.id : undefined;
                      const displayedDates = personTaskDates(task, scheduled, personId);
                      const bars = taskBars(task, rollup ? undefined : scheduled, dayIndexes, personId, coarse);
                      const originalBars = taskBars(task, savedSchedule[task.id], dayIndexes, personId);
                      const milestone = Boolean(task.milestone);
                      const milestoneDate = !milestone
                        ? ''
                        : milestoneDrag.drag?.id === task.id
                          ? milestoneDrag.drag.date
                          : task.earliestStart;
                      const offDay = milestoneOffDay(board, task);
                      const status: TaskStatus = rollup ? rollup.status : (task.status ?? 'todo');
                      const inline = !readOnly && groupBy === 'category' && !rollup;
                      const simple = simpleAssignment(task);
                      const popoverReason = task.assigneeIds.length
                        ? '담당자별로 나눈 배정은 배정 창에서 고쳐요.'
                        : '담당자와 근무일을 함께 정해요.';
                      const barBackground = (active: typeof people) =>
                        barColor === 'status'
                          ? statusColors[task.status ?? 'todo']
                          : !active.length
                            ? '#aeb8ae'
                            : active.length === 1
                              ? active[0].color
                              : `linear-gradient(to bottom, ${active.map((p, i) => `${p.color} ${(i * 100) / active.length}%, ${p.color} ${((i + 1) * 100) / active.length}%`).join(', ')})`;
                      const displayedDuration = personId && scheduled ? displayedDates.length : task.duration;
                      const shifted = Boolean(changedIds?.has(task.id));
                      const childBlocked = childBlock(visualBoard, row);
                      return (
                        <div
                          className={`task-row ${rollup ? 'task-summary' : ''} ${milestone ? 'task-milestone' : ''} ${reorder.marker('task', task.id)} ${bars.lanes ? 'with-participation-lanes' : ''} ${!scheduled && !milestone ? 'task-unassigned' : ''} ${shifted ? 'preview-shifted' : ''} ${drag.armed === task.id ? 'moving-task' : ''} ${located?.taskId === task.id && (!located.personId || !personId || located.personId === personId) ? 'located-task' : ''}`}
                          key={task.id}
                          style={{ '--participation-lanes': bars.lanes } as CSSProperties}
                          data-category-id={task.categoryId}
                          data-group-person={personId}
                          data-person-lanes={bars.lanes + 1}
                          data-task-id={task.id}
                          data-depth={row.depth}
                          data-wbs-number={row.number}
                          data-start={milestone ? milestoneDate : (scheduled?.start ?? '')}
                          data-end={milestone ? milestoneDate : (scheduled?.end ?? '')}
                          data-status={status}
                        >
                          <div
                            className="task-info sticky-info"
                            onClick={() => {
                              if (!adjust.active) edit(task);
                            }}
                          >
                            <div
                              className="task-name-with-jump"
                              style={groupBy === 'category' ? { paddingLeft: (row.depth - 1) * 14 } : undefined}
                            >
                              {!readOnly && groupBy === 'category' && (
                                <button
                                  className="reorder-handle"
                                  {...reorder.handle({
                                    kind: 'task',
                                    id: task.id,
                                    categoryId: task.categoryId,
                                    name: task.title,
                                  })}
                                >
                                  <GripVertical size={14} />
                                </button>
                              )}
                              {rollup && groupBy === 'category' && (
                                <button
                                  className="task-tree-toggle"
                                  aria-label={`${task.title} 하위 업무 ${collapsed.has(taskCollapseKey(task.id)) ? '펼치기' : '접기'}`}
                                  aria-expanded={!collapsed.has(taskCollapseKey(task.id))}
                                  onClick={e => {
                                    e.stopPropagation();
                                    toggle(taskCollapseKey(task.id));
                                  }}
                                >
                                  {collapsed.has(taskCollapseKey(task.id)) ? (
                                    <ChevronRight size={14} />
                                  ) : (
                                    <ChevronDown size={14} />
                                  )}
                                </button>
                              )}
                              <button
                                className="task-name task-details-button"
                                title={`${task.title} · ${readOnly ? '업무 상세 보기' : '업무 정보 편집'}`}
                                aria-label={`${task.title} ${readOnly ? '업무 상세 보기' : '업무 정보 편집'}`}
                              >
                                <span className="task-text">
                                  <span className="task-title-line">
                                    <span
                                      className={`task-status-dot status-${status}`}
                                      aria-hidden="true"
                                      title={`상태 · ${statusLabels[status]}${rollup ? ' (하위 업무에서 계산)' : ''}`}
                                    />
                                    <span className="task-wbs-number">{row.number}</span>
                                    <span className="task-title">{task.title}</span>
                                  </span>
                                  <span className="task-subtitle">
                                    {task.code && <span>{task.code}</span>}
                                    <span className={`type-badge ${task.type.toLowerCase()}`}>{task.type}</span>
                                  </span>
                                </span>
                              </button>
                              {!readOnly && groupBy === 'category' && (
                                <button
                                  className="icon-button task-child-add"
                                  disabled={saving}
                                  // Stay focusable so the reason is readable before the form opens.
                                  aria-disabled={Boolean(childBlocked) || undefined}
                                  aria-label={`${task.title}에 하위 업무 추가${childBlocked ? ` · ${childBlocked}` : ''}`}
                                  title={childBlocked || '하위 업무 추가'}
                                  onClick={e => {
                                    e.stopPropagation();
                                    if (!childBlocked) add(task.categoryId, task.id);
                                  }}
                                >
                                  <Plus size={13} />
                                </button>
                              )}
                              {displayedDates.length > 0 && (
                                <button
                                  className="icon-button task-jump"
                                  aria-label={`${task.title}${personId ? ' ' + group.name : ''} 일정으로 이동`}
                                  title="일정으로 이동"
                                  onClick={e => {
                                    e.stopPropagation();
                                    jumpToTask({ taskId: task.id, personId, date: displayedDates[0] });
                                  }}
                                >
                                  <LocateFixed size={13} />
                                </button>
                              )}
                            </div>
                            <button
                              disabled={readOnly || Boolean(rollup) || milestone}
                              className="task-people task-assignment-button"
                              aria-label={`${task.title} 배정 ${scheduled ? '변경' : '하기'}`}
                              title={
                                rollup
                                  ? '요약 업무의 담당자와 일정은 하위 업무에서 배정합니다.'
                                  : milestone
                                    ? '마일스톤은 날짜 하나로 정하고 담당자를 배정하지 않아요.'
                                    : `${participationLabel(board, task)} · 인원·투입일수 변경`
                              }
                              onClick={e => {
                                e.stopPropagation();
                                assign(task, anchor(e.currentTarget));
                              }}
                            >
                              {!people.length ? (
                                <span className="unassigned-label">
                                  {rollup ? '요약' : milestone ? '마일스톤' : '배정'}
                                </span>
                              ) : people.length === 1 ? (
                                <>
                                  <span
                                    className="avatar"
                                    style={{ background: people[0].color + '1c', color: people[0].color }}
                                  >
                                    {people[0].name.slice(-2)}
                                  </span>
                                  <span className="task-person-name">{people[0].name}</span>
                                </>
                              ) : (
                                <>
                                  <span className="avatar-stack">
                                    {people.map(p => (
                                      <span
                                        key={p.id}
                                        className="avatar"
                                        style={{ background: p.color + '25', color: p.color }}
                                        title={`${p.name} ${scheduled?.personDates?.[p.id]?.length ?? task.duration}일`}
                                      >
                                        {p.name.slice(-2)}
                                      </span>
                                    ))}
                                  </span>
                                  <span className="multi-person">{people.length}명</span>
                                </>
                              )}
                            </button>
                            {inline && !milestone ? (
                              <InlineCell
                                className="task-duration"
                                label={`${task.title} 근무일`}
                                title={simple ? '근무일 고치기 · Enter' : popoverReason}
                                display={
                                  <>
                                    {displayedDuration ?? '—'}
                                    {displayedDuration !== null && <span>일</span>}
                                  </>
                                }
                                value={String(task.duration ?? '')}
                                type="number"
                                min={1}
                                max={limits.duration}
                                editable={simple}
                                disabled={cellsBlocked}
                                fallback={element => assign(task, anchor(element))}
                                validate={durationProblem}
                                edit={{ taskId: task.id, field: 'duration' }}
                              />
                            ) : (
                              <div className="task-duration">
                                {displayedDuration ?? '—'}
                                {displayedDuration !== null && <span>일</span>}
                              </div>
                            )}
                            {inline && milestone ? (
                              <InlineCell
                                className="task-dates"
                                label={`${task.title} 마일스톤 날짜`}
                                title={offDay ? milestoneMessages.offDay : '마일스톤 날짜 고치기 · Enter'}
                                display={
                                  <>
                                    <span>{milestoneDate ? shortDate(milestoneDate) : '날짜 없음'}</span>
                                    {offDay && (
                                      <span className="milestone-warning">
                                        <TriangleAlert size={12} aria-hidden="true" />
                                      </span>
                                    )}
                                  </>
                                }
                                value={task.earliestStart}
                                type="date"
                                min="2000-01-01"
                                max="2100-12-31"
                                editable
                                disabled={cellsBlocked}
                                validate={value =>
                                  !value
                                    ? milestoneMessages.date
                                    : value !== task.earliestStart && !isWorkday(board, value)
                                      ? milestoneMessages.workdayOnly
                                      : ''
                                }
                                edit={{ taskId: task.id, field: 'milestoneDate' }}
                              />
                            ) : inline && !milestone ? (
                              <InlineCell
                                className="task-dates"
                                label={`${task.title} 시작일`}
                                title={simple ? '시작일 고치기 · Enter' : popoverReason}
                                display={
                                  scheduled ? (
                                    <>
                                      <span>{shortDate(displayedDates[0] ?? scheduled.start)}</span>
                                      <span className="date-divider">→</span>
                                      <span>{shortDate(displayedDates.at(-1) ?? scheduled.end)}</span>
                                    </>
                                  ) : (
                                    <span className="unassigned-label">미배정</span>
                                  )
                                }
                                value={scheduled?.start ?? ''}
                                type="date"
                                min="2000-01-01"
                                max="2100-12-31"
                                editable={simple}
                                disabled={cellsBlocked}
                                fallback={element => assign(task, anchor(element))}
                                validate={value => (value ? '' : '시작일을 입력해 주세요.')}
                                edit={{ taskId: task.id, field: 'start' }}
                              />
                            ) : (
                              <div className="task-dates">
                                {milestone ? (
                                  <>
                                    <span>{milestoneDate ? shortDate(milestoneDate) : '날짜 없음'}</span>
                                    {offDay && (
                                      <span className="milestone-warning" title={milestoneMessages.offDay}>
                                        <TriangleAlert size={12} aria-hidden="true" />
                                        <span className="sr-only">{milestoneMessages.offDay}</span>
                                      </span>
                                    )}
                                  </>
                                ) : scheduled ? (
                                  <>
                                    <span>
                                      {shortDate(rollup ? scheduled.start : (displayedDates[0] ?? scheduled.start))}
                                    </span>
                                    <span className="date-divider">→</span>
                                    <span>
                                      {shortDate(rollup ? scheduled.end : (displayedDates.at(-1) ?? scheduled.end))}
                                    </span>
                                  </>
                                ) : (
                                  <span className="unassigned-label">미배정</span>
                                )}
                              </div>
                            )}
                            {milestone ? (
                              <div
                                className={`task-progress task-milestone-status status-${status}`}
                                title="마일스톤은 진행률 대신 상태로 관리해요."
                              >
                                {statusLabels[status]}
                              </div>
                            ) : (
                              <button
                                type="button"
                                className={`task-progress${progress === 100 ? ' is-complete' : ''}`}
                                disabled={
                                  Boolean(rollup) ||
                                  readOnly ||
                                  saving ||
                                  adjust.active ||
                                  Boolean(drag.armed || range.selection)
                                }
                                aria-label={`${task.title} ${rollup ? '롤업 진행률' : '진행률'} ${progress}%${rollup ? '' : ' 수정'}`}
                                title={
                                  rollup ? '배정된 하위 업무의 근무일로 가중 평균한 진행률' : '클릭하여 진행률 수정'
                                }
                                onClick={event => {
                                  event.stopPropagation();
                                  setTooltip(null);
                                  editProgress(task, anchor(event.currentTarget));
                                }}
                              >
                                <span>
                                  {progress}
                                  <small>%</small>
                                </span>
                                <span className="task-progress-track" aria-hidden="true">
                                  <span style={{ width: `${progress}%` }} />
                                </span>
                              </button>
                            )}
                          </div>
                          <div
                            className="task-track"
                            style={trackStyle}
                            title={
                              rollup
                                ? '하위 업무의 일정을 요약한 기간입니다.'
                                : coarse
                                  ? '업무를 눌러 정보를 확인하세요.'
                                  : milestone
                                    ? '마일스톤 날짜 · 다이아몬드를 끌어 옮겨요.'
                                    : '빈 날짜 칸을 클릭하거나 드래그해서 배정'
                            }
                            onPointerDown={e => {
                              setTooltip(null);
                              if (coarse || rollup || milestone) return;
                              range.pointerDown(
                                e,
                                task,
                                board.people.some(p => p.id === personId) ? personId : undefined,
                              );
                            }}
                          >
                            {backgrounds}
                            {rollup?.start && rollup.end && rollup.start <= days.at(-1)! && rollup.end >= days[0] && (
                              <div
                                className="summary-bar"
                                role={coarse ? 'button' : 'img'}
                                tabIndex={coarse ? 0 : undefined}
                                onClick={coarse ? () => edit(task) : undefined}
                                onKeyDown={
                                  coarse
                                    ? e => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          edit(task);
                                        }
                                      }
                                    : undefined
                                }
                                aria-label={`${task.title} 요약 일정 ${rollup.start}부터 ${rollup.end}까지 · ${rollup.progress}%`}
                                style={{
                                  left:
                                    Math.max(
                                      0,
                                      days.findIndex(date => date >= rollup.start!),
                                    ) *
                                      zoom +
                                    (coarse ? 0 : 3),
                                  width: Math.max(
                                    coarse ? 2 : 0,
                                    days.filter(date => date >= rollup.start! && date <= rollup.end!).length * zoom -
                                      (coarse ? 0 : 6),
                                  ),
                                }}
                              />
                            )}
                            {milestone && milestoneDate && !dayIndexes.has(milestoneDate) && (
                              <button
                                className="milestone-outside"
                                onClick={() => jumpToTask({ taskId: task.id, date: milestoneDate, reveal: true })}
                              >
                                {milestoneDate} 마일스톤으로 이동
                              </button>
                            )}
                            {milestone && milestoneDate && dayIndexes.has(milestoneDate) && (
                              <button
                                type="button"
                                className={`milestone-marker${offDay ? ' is-off-day' : ''}${milestoneDrag.drag?.id === task.id ? (milestoneDrag.drag.valid ? ' is-moving' : ' is-invalid') : ''}`}
                                data-task-id={task.id}
                                data-date={milestoneDate}
                                style={{ left: dayIndexes.get(milestoneDate)! * zoom + zoom / 2 }}
                                aria-label={`${task.title} 마일스톤 ${milestoneDate}${offDay ? ' · 휴무일' : ''}${readOnly || coarse ? ' · 눌러서 업무 정보' : ' · 끌어서 날짜 변경, 눌러서 편집'}`}
                                title={`${task.title} · ${milestoneDate}${offDay ? ` · ${milestoneMessages.offDay}` : ''}${readOnly || coarse ? '' : ' · 끌어서 날짜 변경'}`}
                                {...(readOnly || coarse ? {} : milestoneDrag.handlers(task))}
                                onClick={e => {
                                  e.stopPropagation();
                                  if (milestoneDrag.clickAllowed(e.detail === 0)) edit(task);
                                }}
                              >
                                <Diamond size={16} aria-hidden="true" />
                              </button>
                            )}
                            {!coarse &&
                              people
                                .filter(p => !personId || p.id === personId)
                                .flatMap((p, lane) => {
                                  const work = personTaskDates(task, scheduled, p.id);
                                  return (absence.spans.get(p.id) ?? [])
                                    .filter(({ item }) => reservationInterruptsWork(work, item))
                                    .map(({ item, first, count }) => (
                                      <span
                                        key={item.id}
                                        className="reserved-cell"
                                        data-person={p.id}
                                        data-date={days[first]}
                                        data-end={days[first + count - 1]}
                                        title={`${p.name} · ${item.label}`}
                                        style={
                                          {
                                            left: first * zoom + 1,
                                            width: count * zoom - 2,
                                            '--reserved-color': p.color,
                                            '--bar-lane': lane,
                                          } as CSSProperties
                                        }
                                      />
                                    ));
                                })}
                            {!coarse &&
                              activeRange?.taskId === task.id &&
                              (!activeRange.personId || !personId || activeRange.personId === personId) &&
                              days.map((date, index) =>
                                date >= activeRange.start && date <= activeRange.end && !holidays.has(date) ? (
                                  <span
                                    className="range-selection-cell"
                                    data-date={date}
                                    key={date}
                                    style={{ left: index * zoom + 1, width: zoom - 2 }}
                                  />
                                ) : null,
                              )}
                            {shifted &&
                              originalBars.segments
                                .filter(segment =>
                                  segment.personIds.some(
                                    id =>
                                      personTaskDates(task, savedSchedule[task.id], id).join() !==
                                      personTaskDates(task, scheduled, id).join(),
                                  ),
                                )
                                .map(segment => (
                                  <span
                                    key={`${segment.personIds.join(',')}:${segment.start}`}
                                    className="task-original-outline"
                                    data-lane={segment.lane}
                                    style={
                                      {
                                        left: segment.start * zoom + 3,
                                        width: segment.length * zoom - 6,
                                        borderColor:
                                          board.people.find(p => p.id === segment.personIds[0])?.color ?? '#aeb8ae',
                                        '--bar-lane': segment.lane,
                                      } as CSSProperties
                                    }
                                  />
                                ))}
                            {bars.segments.map(segment => {
                              const active = segment.personIds.map(id => peopleById.get(id)!);
                              const names = active.map(p => p.name + loadSuffix(task, p.id)).join(' · ') || '미투입';
                              const workdays = segment.workdays ?? segment.length;
                              const label =
                                segment.length * zoom >= 90
                                  ? `${names} · ${workdays}일`
                                  : active.length === 1 && segment.length * zoom >= 38
                                    ? names
                                    : `${workdays}일`;
                              const firstDate = days[segment.start],
                                lastDate = days[segment.start + segment.length - 1];
                              return (
                                <button
                                  data-task-id={task.id}
                                  key={`${segment.personIds.join(',')}:${segment.start}`}
                                  data-people={segment.personIds.join(',')}
                                  data-date={firstDate}
                                  data-lane={segment.lane}
                                  title={`${names} · ${workdays}일 · ${readOnly || coarse ? '클릭: 업무 상세' : '클릭: 일정 조정 · 드래그: 해당 담당자 이동'}`}
                                  aria-label={`${task.title} ${readOnly || coarse ? '업무 상세' : '일정 빠른 조정'}, ${names}, ${shortDate(firstDate)}부터 ${shortDate(lastDate)}, ${workdays}일 참여`}
                                  className="task-bar"
                                  data-moving={
                                    drag.armed === task.id &&
                                    segment.personIds.some(id => drag.armedPeople.includes(id))
                                  }
                                  style={
                                    {
                                      left: segment.start * zoom + (coarse ? 0 : 3),
                                      width: coarse ? Math.max(2, segment.length * zoom) : segment.length * zoom - 6,
                                      background: barBackground(active),
                                      '--bar-lane': segment.lane,
                                    } as CSSProperties
                                  }
                                  onPointerDown={e => {
                                    if (coarse || readOnly || reorder.drag) return;
                                    e.stopPropagation();
                                    setTooltip(null);
                                    drag.pointerDown(e, task, anchor(e.currentTarget), segment.personIds);
                                  }}
                                  onClick={e => {
                                    if (readOnly || coarse) {
                                      edit(task);
                                      return;
                                    }
                                    if (e.detail === 0 && !drag.preview && !drag.armed) {
                                      setTooltip(null);
                                      drag.openQuick(task, anchor(e.currentTarget), segment.personIds);
                                    }
                                  }}
                                  onMouseEnter={e => {
                                    if (
                                      reorder.drag ||
                                      adjust.active ||
                                      drag.quick ||
                                      drag.armed ||
                                      drag.preview ||
                                      range.selection ||
                                      saving
                                    )
                                      return;
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    setTooltip({
                                      task,
                                      people: segment.personIds,
                                      days: workdays,
                                      start: firstDate,
                                      end: lastDate,
                                      x: Math.min(rect.left, window.innerWidth - 285),
                                      y: rect.bottom + 8,
                                    });
                                  }}
                                  onMouseLeave={() => setTooltip(null)}
                                >
                                  <span>{label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  {!readOnly && !isCollapsed && group.tasks.length === 0 && (
                    <div className="empty-group">
                      <button onClick={() => add(groupBy === 'category' ? group.id : undefined)}>
                        <Plus size={14} />첫 업무 추가하기
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          {!groups.some(g => g.tasks.length) && tasks.length === 0 && board.tasks.length > 0 && (
            <div className="no-results">
              <ListFilter size={24} />
              <strong>조건에 맞는 업무가 없어요</strong>
              <p>검색어나 담당자 필터를 바꿔 보세요.</p>
            </div>
          )}
          {!readOnly && !board.categories.length && (
            <div className="no-results">
              <Folder size={28} />
              <strong>첫 업무로 일정을 시작해 보세요</strong>
              <p>업무를 추가하면서 카테고리도 함께 만들 수 있어요.</p>
              <button className="button primary" onClick={() => add()}>
                <Plus size={16} />
                업무 추가
              </button>
            </div>
          )}
          {!readOnly && (
            <div className="sheet-add-row">
              <button onClick={() => add()} className="sticky-info">
                <Plus size={15} />새 업무 추가
              </button>
              <div style={trackStyle} />
            </div>
          )}
        </div>
        {tooltip && schedule[tooltip.task.id] && !drag.quick && !drag.armed && !drag.preview && (
          <div
            role="tooltip"
            className="bar-tooltip"
            style={{ left: tooltip.x, top: Math.min(tooltip.y, window.innerHeight - 125) }}
          >
            <strong>{tooltip.task.title}</strong>
            <span>
              {tooltip.people.map(id => (peopleById.get(id)?.name ?? '') + loadSuffix(tooltip.task, id)).join(' · ') ||
                '미투입'}{' '}
              · {tooltip.days}일
            </span>
            <span>
              {shortDate(tooltip.start)} — {shortDate(tooltip.end)}
            </span>
            <small>{readOnly || coarse ? '클릭: 업무 상세' : '클릭: 일정 조정 · 드래그: 해당 담당자 이동'}</small>
          </div>
        )}
        {drag.quick && quickTask && savedSchedule[quickTask.id] && (
          <SchedulePopover
            error={drag.actionError}
            allowOverlap={board.allowOverlap}
            task={selectedTask!}
            scheduled={selectedSchedule!}
            personName={personNames(board, drag.quick.personIds, ' · ')}
            anchor={drag.quick.anchor}
            saving={saving}
            changeDuration={offset => void drag.changeDuration(offset)}
            move={drag.arm}
            unassign={() => void drag.unassign()}
            reassign={() => {
              const position = drag.quick!.anchor;
              drag.closeQuick();
              assign(quickTask, position);
            }}
            onClose={drag.closeQuick}
          />
        )}
        {range.selection && (
          <div className="drag-instruction" role="status">
            <Plus size={16} />
            <span>
              {shortDate(range.selection.start)} → {shortDate(range.selection.end)} ·{' '}
              {days.filter(d => d >= range.selection!.start && d <= range.selection!.end && !holidays.has(d)).length}
              업무일<small>놓은 뒤 담당자 선택 · Esc로 취소</small>
            </span>
            <button className="icon-button" aria-label="범위 선택 취소" onClick={range.cancel}>
              <X size={16} />
            </button>
          </div>
        )}
        {milestoneDrag.drag && (
          <div className={`drag-instruction ${milestoneDrag.drag.valid ? '' : 'invalid-drop'}`} role="status">
            <Diamond size={16} />
            <span>
              {milestoneDrag.message || `${milestoneDrag.drag.title} · ${shortDate(milestoneDrag.drag.date)}`}
              <small>놓으면 저장 · Esc로 취소</small>
            </span>
            <button className="icon-button" aria-label="마일스톤 이동 취소" onClick={milestoneDrag.cancel}>
              <X size={16} />
            </button>
          </div>
        )}
        {drag.armed && (
          <div className={`drag-instruction ${drag.preview?.error ? 'invalid-drop' : ''}`} role="status">
            <MoveHorizontal size={16} />
            <span>
              {drag.preview
                ? drag.preview.error ||
                  `${shortDate(movingSchedule!.start)} → ${shortDate(movingSchedule!.end)} · ${scopeTask(movingTask!, drag.armedPeople).duration}일 · ${personNames(board, drag.armedPeople)} · 다른 업무 ${drag.preview.changed}개 조정`
                : '막대를 잡고 원하는 날짜로 끌어 주세요.'}
              <small>{saving ? '저장 중…' : '놓으면 저장 · Esc로 취소'}</small>
            </span>
            <button className="icon-button" aria-label="이동 취소" onClick={drag.cancel} disabled={saving}>
              <X size={16} />
            </button>
          </div>
        )}
      </div>
      {adjust.active && changesOpen && !adjust.direct && adjust.original && adjust.preview && !adjust.preview.error && (
        <ScheduleChangesPanel
          before={adjust.original.board}
          beforeSchedule={adjust.original.schedule}
          after={adjust.preview.board}
          afterSchedule={adjust.preview.schedule}
          onClose={() => setChangesOpen(false)}
          jump={target => {
            jumpToTask(target);
            setChangesOpen(false);
          }}
        />
      )}
      {adjust.active &&
        adjust.direct &&
        adjust.original &&
        (adjust.draft.mode === 'leave' ? (
          <LeaveForm
            floating
            board={adjust.original.board}
            leave={adjust.original.board.leaves.find(l => l.id === adjust.draft.editingId)}
            initial={{
              id: adjust.original.id,
              personId: adjust.draft.personId,
              start: adjust.draft.start || currentDate,
              end: adjust.draft.end || currentDate,
              label: adjust.draft.label,
              reschedule: adjust.draft.reschedule,
            }}
            saving={saving}
            commit={commit}
            onClose={adjust.close}
            onSaved={() => closePersonAdjustment(true)}
            onPreview={adjust.directPreview}
          />
        ) : (
          <PersonScheduleDialog
            board={adjust.original.board}
            schedule={adjust.original.schedule}
            saving={saving}
            commit={commit}
            onClose={adjust.close}
            onSaved={() => closePersonAdjustment(true)}
            initialPersonId={adjust.draft.personId}
            initialPersonIds={adjust.draft.personIds}
            initialStart={adjust.draft.start || undefined}
            initialEnd={adjust.draft.end || undefined}
            initialTab={adjust.draft.mode}
            initialEditingId={adjust.draft.editingId}
            onPreview={adjust.directPreview}
          />
        ))}
    </>
  );
}
