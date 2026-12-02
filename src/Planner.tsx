import { InlineEditingContext, useInlineEditing } from './inlineEditing';
import { scheduleCSV } from './csvExport';
import './project.css';
import ProjectPanel from './ProjectPanel';
import { type StoredDocument } from './projectDocuments';
import { BaselinePanel } from './BaselinePanel';
// Bundled with the planner: a screen chunk fetched on click can fail after the page loaded (C279).
import WbsImportDialog from './WbsImportDialog';
import { useExcelExport } from './useExcelExport';
import { saveBoardBackup, saveFile } from './download';
import { WorkspaceEditing } from './WorkspaceEditing';
import { demoState } from './demo';
import { ScheduleRecovery } from './ScheduleRecovery';
import { pollDelay } from './polling';
import { DemoTutorial } from './DemoTutorial';
import { tutorialDate, tutorialTab, type TutorialStepId, type TutorialSignal } from './tutorialSteps';
import type { AdjustmentDraft, PersonAdjustmentRequest } from './usePersonAdjustment';
import { validateLocalBoard } from './validateLocalBoard';
import { useViewPreferences } from './viewPreferences';
import { useInfoColumnWidth } from './useInfoColumnWidth';
import { useQuickUndo } from './useQuickUndo';
import type { CommitOptions, RecoveryDraft } from './editing';
import {
  clearSharedRecovery,
  readRecovery,
  readSharedRecovery,
  storeRecovery,
  storeSharedRecovery,
} from './recoveryStorage';
import { RecoveryDialog } from './RecoveryDialog';
import { TaskDetails } from './TaskDetails';
import { statusColors, statusLabels, summaryIds, taskTree, taskCollapseKey } from './taskHierarchy';
import { PlannerHelp } from './PlannerHelp';
import { timelineDays, timelineEnd } from './calendar';
import { timelineScale } from './timelineScale';
import type { ScheduleFocus, TimelineNavigation } from './ScheduleChanges';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Activity,
  ArrowDownToLine,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CalendarClock,
  CircleHelp,
  CloudCheck,
  Coffee,
  Download,
  History,
  Link,
  LoaderCircle,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { Dialog } from './Dialog';
import { TaskForm } from './Forms';
import { WbsTable } from './WbsTable';
import { LegacyDocuments } from './LegacyDocuments';
import { SettingsForm } from './SettingsForm';
import { TeamForm } from './TeamForm';
import { DayKindPopover, VacationPopover, type DayAnchor } from './DayPopover';
import { Timeline } from './Timeline';
import { ProgressPopover } from './ProgressPopover';
import { AssignmentPopover } from './AssignmentPopover';
import { RangeAssignmentPopover } from './RangeAssignmentPopover';
import type { RangeSelection } from './useRangeSelection';
import { calculateSchedule, prepareEdit, setOverlapMode } from './scheduling';
import {
  day,
  hasAssignment,
  iso,
  today,
  uid,
  toggled,
  personNames,
  type Board,
  type BoardState,
  type Task,
} from './types';
import { scheduleUrl } from './api';

type Modal =
  | { type: 'progress'; task: Task; anchor: DayAnchor }
  | ({ type: 'personSchedule' } & PersonAdjustmentRequest)
  | { type: 'rangeAssignment'; task: Task; range: RangeSelection; anchor: DayAnchor }
  | { type: 'assignment'; task: Task; anchor: DayAnchor }
  | { type: 'day' | 'vacationDay'; date: string; anchor: DayAnchor }
  | { type: 'task'; task?: Task; categoryId?: string; parentId?: string }
  | { type: 'team' | 'settings' | 'history' | 'help' | 'leaves' | 'wbsImport' }
  | null;

type PlannerProps = { workspaceId: string; userId: string | null; shareToken?: string; onShare: () => void };

export default function Planner({ workspaceId, userId, shareToken, onShare }: PlannerProps) {
  const demo = workspaceId === 'demo';
  const [projectTab, setProjectTab] = useState<'schedule' | 'workload' | 'wbs'>('schedule');
  const projectPanelRef = useRef<HTMLDivElement>(null);
  const [documentBusy, setDocumentBusy] = useState(false);
  const [baselineBusy, setBaselineBusy] = useState(false);
  const projectBusy = documentBusy || baselineBusy;
  const [tutorialStep, setTutorialStep] = useState<TutorialStepId | null>('overview');
  const tutorialControlsScroll = demo && tutorialStep !== null && tutorialTab(tutorialStep) === projectTab;
  const previousProjectTab = useRef(projectTab);
  useEffect(() => {
    if (previousProjectTab.current === projectTab) return;
    previousProjectTab.current = projectTab;
    // The guide reveals its field in a layout effect. A later generic reset
    // must not undo that scroll when the panel is already available.
    if (!tutorialControlsScroll && projectPanelRef.current) projectPanelRef.current.scrollTop = 0;
  }, [projectTab, tutorialControlsScroll]);
  const [tutorialSignals, setTutorialSignals] = useState<Partial<Record<TutorialSignal, number>>>({});
  const tutorialActivity = useCallback((signal: TutorialSignal) => {
    setTutorialSignals(old => ({ ...old, [signal]: (old[signal] ?? 0) + 1 }));
  }, []);
  const demoDocuments = useRef<StoredDocument[]>([]);
  const recoveryUser = shareToken ? null : userId;
  const [accessEpoch, setAccessEpoch] = useState(0);
  const sharedScope = useRef<string | null>(null);
  const [accessNotice, setAccessNotice] = useState('');
  const [recoveryStored, setRecoveryStored] = useState(true);
  const demoHistory = useRef<{ data: Board; entry: BoardState['history'][number] }[]>([]);
  const workspaceRef = useRef(workspaceId);
  const {
    infoWidth,
    setInfoWidth,
    view,
    personFilter,
    zoom,
    rangeStart,
    collapsed,
    setView,
    setPersonFilter,
    setZoom,
    setRangeStart,
    setCollapsed,
    initialPosition,
    recordPosition,
    barColor,
    setBarColor,
    workloadUnit,
    setWorkloadUnit,
  } = useViewPreferences(workspaceId);
  const [state, setState] = useState<BoardState | null>(() => (demo ? demoState() : null));
  const readOnly = state?.access?.canEdit !== true;
  const stateTag = useRef<string | null>(null);
  const deferredState = useRef<BoardState | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [error, setError] = useState('');
  const [workspaceMissing, setWorkspaceMissing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [saving, setSaving] = useState(false);
  const [overlapPending, setOverlapPending] = useState<boolean | null>(null);
  const savingRef = useRef(false);
  const timelineBusyRef = useRef(false);
  const [timelineBusy, setTimelineBusy] = useState(false);
  const lockTimeline = useCallback((busy: boolean) => {
    timelineBusyRef.current = busy;
    setTimelineBusy(busy);
  }, []);
  const [modal, setModal] = useState<Modal>(null);
  const [tutorialEpoch, setTutorialEpoch] = useState(0);
  const [tutorialAdjustment, setTutorialAdjustment] = useState<AdjustmentDraft | null>(null);
  const modalRef = useRef(modal);
  modalRef.current = modal;
  const [modalRevision, setModalRevision] = useState<number>();
  const [toast, setToast] = useState<{ text: string; error?: boolean; undoRevision?: number } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [query, applyQuery] = useState('');
  const [queryInput, setQueryInput] = useState('');
  const setQuery = (value: string) => {
    setQueryInput(value);
    applyQuery(value);
  };
  const [todayScroll, setTodayScroll] = useState(0);
  const [visibleMonths, setVisibleMonths] = useState({ start: rangeStart, end: rangeStart });
  const visibleDates = useCallback((start: string, end: string) => {
    const from = start.slice(0, 7) + '-01',
      to = end.slice(0, 7) + '-01';
    setVisibleMonths(old => (old.start === from && old.end === to ? old : { start: from, end: to }));
  }, []);
  const [exportOpen, setExportOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  useEffect(() => {
    if (!state) return;
    if (
      personFilter !== 'all' &&
      personFilter !== '__unassigned' &&
      !state.data.people.some(p => p.id === personFilter)
    )
      setPersonFilter('all');
    const valid = new Set([
      ...state.data.people.map(p => p.id),
      '__unassigned',
      '__milestones',
      ...state.data.categories.map(c => c.id),
      ...[...summaryIds(state.data)].map(taskCollapseKey),
    ]);
    if ([...collapsed].some(id => !valid.has(id)))
      setCollapsed(previous => new Set([...previous].filter(id => valid.has(id))));
  }, [state, personFilter, view, collapsed]);
  const notify = useCallback((text: string, error = false, undoRevision?: number) => {
    clearTimeout(toastTimer.current);
    setToast({ text, error, undoRevision });
    toastTimer.current = setTimeout(() => setToast(null), error ? 9000 : 4500);
  }, []);
  const { exporting, exportExcel } = useExcelExport(workspaceId, notify);
  const [searchCollapsed, setSearchCollapsed] = useState(new Set<string>());
  const effectiveCollapsed = query.trim() ? searchCollapsed : collapsed;
  useEffect(() => setSearchCollapsed(new Set()), [query]);
  const [navigation, setNavigation] = useState<TimelineNavigation | null>(null);
  const navigationToken = useRef(0);
  const editBase = useRef<Board | null>(null);
  const uncertainSave = useRef<{ space: string; revision: number; prepared: Board } | null>(null);
  const originView = useRef<{
    start: string;
    left: number;
    top: number;
    query: string;
    personFilter: string;
    view: typeof view;
    zoom: number;
    collapsed: Set<string>;
    jumped: boolean;
  } | null>(null);
  const [recovery, setRecovery] = useState<RecoveryDraft | null>(() =>
    demo ? null : readRecovery(workspaceId, recoveryUser),
  );
  const recoveryRef = useRef(recovery);
  recoveryRef.current = recovery;
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const infoColumn = useInfoColumnWidth({
    workspace: workspaceId,
    preferred: infoWidth,
    persist: setInfoWidth,
    disabled: saving || timelineBusy || Boolean(modal || recovery),
    lock: lockTimeline,
  });
  const recoveryOpenRef = useRef(recoveryOpen);
  recoveryOpenRef.current = recoveryOpen;
  const keepRecovery = (value: RecoveryDraft | null, space = workspaceRef.current) => {
    if (space !== 'demo')
      setRecoveryStored(
        shareToken
          ? storeSharedRecovery(space, sharedScope.current, shareToken, value)
          : storeRecovery(space, recoveryUser, value),
      );
    if (space === workspaceRef.current) {
      recoveryRef.current = value;
      setRecovery(value);
    }
  };
  useEffect(() => {
    if (!recovery || recoveryStored) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [recovery, recoveryStored]);
  const inline = useInlineEditing({
    current: () => stateRef.current,
    commit: (data, description, options) => commit(data, description, options),
    recover: (base, data, description, intent) => {
      keepRecovery({ id: uid(), workspace: workspaceRef.current, base, data, description, intent });
      setRecoveryOpen(true);
      clearTimeout(toastTimer.current);
      setToast(null);
    },
  });
  // Controlled input must update in the input event, including IME composition.
  // Only the row filter waits for the open cell; apply the newest query after save or Esc.
  useEffect(() => {
    if (!inline.active) applyQuery(queryInput);
  }, [inline.active, queryInput]);
  const changeQuery = (value: string) => {
    setQueryInput(value);
    if (!inline.active) applyQuery(value);
    else void inline.leave();
  };
  const changeView = (value: typeof view) => {
    const apply = () => {
      setView(value);
      setCollapsed(new Set());
      setSearchCollapsed(new Set());
    };
    if (!inline.active) apply();
    else
      void inline.leave().then(ok => {
        if (ok) apply();
      });
  };
  const changePersonFilter = (value: string) => {
    if (!inline.active) setPersonFilter(value);
    else
      void inline.leave().then(ok => {
        if (ok) setPersonFilter(value);
      });
  };
  const quickUndo = useQuickUndo(workspaceId, state);
  // A scale change keeps the left-edge date; past the new range, the range starts at its month (D26).
  const changeZoom = (next: number) => {
    const timeline = document.querySelector('.timeline');
    const dates = timelineDays(rangeStart, today(), timelineScale(zoom).months);
    const date = dates[Math.min(dates.length - 1, Math.max(0, Math.floor((timeline?.scrollLeft ?? 0) / zoom)))];
    const start =
      date && date > timelineEnd(rangeStart, today(), timelineScale(next).months)
        ? date.slice(0, 7) + '-01'
        : rangeStart;
    const left = Math.max(0, timelineDays(start, today(), timelineScale(next).months).indexOf(date)) * next;
    setRangeStart(start);
    setZoom(next);
    setNavigation({ token: ++navigationToken.current, position: { left, top: timeline?.scrollTop ?? 0 } });
    return { start, left };
  };
  const openModal = (value: Modal) => {
    if (readOnly && !(value?.type === 'task' && value.task)) return;
    if (timelineBusyRef.current || savingRef.current) return;
    if (recoveryRef.current && value?.type !== 'history' && !(value?.type === 'task' && value.task)) {
      setRecoveryOpen(true);
      return;
    }
    if (value?.type === 'personSchedule') {
      clearTimeout(toastTimer.current);
      setToast(null);
      const timeline = document.querySelector('.timeline');
      let adjustedStart = rangeStart,
        adjustedZoom = zoom,
        adjustedLeft = timeline?.scrollLeft ?? 0;
      if (timelineScale(zoom).unit !== 'day') {
        ({ start: adjustedStart, left: adjustedLeft } = changeZoom(42));
        adjustedZoom = 42;
        notify('날짜를 고르기 위해 일 단위 눈금으로 바꿨어요');
      }
      // Cancellation may restore a task jump, but must never restore the coarse scale (D26).
      originView.current = {
        start: adjustedStart,
        left: adjustedLeft,
        top: timeline?.scrollTop ?? 0,
        query,
        personFilter,
        view,
        zoom: adjustedZoom,
        collapsed: new Set(collapsed),
        jumped: false,
      };
    }
    editBase.current = stateRef.current?.data ?? null;
    setModalRevision(stateRef.current?.revision);
    setModal(value);
    setExportOpen(false);
    setToolsOpen(false);
  };
  const pageActive = useRef(true);
  const discardPrivateDraft = () => {
    inline.clear();
    deferredState.current = null;
    stateTag.current = null;
    keepRecovery(null);
    setRecoveryOpen(false);
    recoveryOpenRef.current = false;
    setModal(null);
    modalRef.current = null;
    editBase.current = null;
    uncertainSave.current = null;
    quickUndo.clear(workspaceRef.current);
  };
  const pollFailures = useRef(0);
  const loading = useRef<{ workspace: string; token: symbol; controller: AbortController } | null>(null);
  const cancelLoad = () => {
    loading.current?.controller.abort();
    loading.current = null;
  };
  const load = useCallback(async () => {
    if (demo || !pageActive.current || savingRef.current) return;
    const requestedWorkspace = workspaceRef.current;
    if (loading.current?.workspace === requestedWorkspace) return;
    const token = Symbol(),
      controller = new AbortController();
    loading.current = { workspace: requestedWorkspace, token, controller };
    const previous = stateRef.current;
    try {
      const response = await fetch(scheduleUrl('/api/state', requestedWorkspace, shareToken), {
        signal: controller.signal,
        headers: previous && stateTag.current ? { 'If-None-Match': stateTag.current } : {},
      });
      const next: (BoardState & { error?: string }) | null =
        response.status === 304 ? deferredState.current : await response.json();
      // Read all bodies before checking the edit lock, including conditional replies.
      if (
        controller.signal.aborted ||
        !pageActive.current ||
        requestedWorkspace !== workspaceRef.current ||
        loading.current?.token !== token
      )
        return;
      if (response.status === 404 || response.status === 401) {
        discardPrivateDraft();
        stateRef.current = null;
        setState(null);
        setWorkspaceMissing(true);
        setOffline(false);
        setError(
          '워크스페이스에 접근할 수 없어요. 공유 또는 로그인 상태를 확인해 주세요. 열려 있던 입력과 보관된 초안은 저장하지 않고 정리했어요.',
        );
        return;
      }
      if (!response.ok && response.status !== 304)
        throw new Error(next?.error || '일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      if (next?.access && !next.access.canEdit && (!stateRef.current || stateRef.current.access?.canEdit)) {
        discardPrivateDraft();
        lockTimeline(false);
        setAccessEpoch(n => n + 1);
        if (stateRef.current?.access?.canEdit)
          setAccessNotice(
            '편집 권한이 해제됐어요. 열려 있던 입력과 보관된 초안은 저장하지 않고 정리했어요. 필요한 경우 소유자에게 편집 권한을 다시 요청해 주세요.',
          );
      }
      if (shareToken && next?.access) {
        const scope = next.access.canEdit ? (next.access.draftScope ?? null) : null;
        if (!scope) clearSharedRecovery(requestedWorkspace);
        if (scope !== sharedScope.current) {
          if (sharedScope.current) {
            discardPrivateDraft();
            lockTimeline(false);
            setAccessEpoch(n => n + 1);
          }
          sharedScope.current = scope;
          const stored = scope ? readSharedRecovery(requestedWorkspace, scope) : null;
          recoveryRef.current = stored;
          setRecovery(stored);
          setRecoveryStored(true);
        }
      }
      if (response.ok) {
        stateTag.current = response.headers.get('ETag');
        deferredState.current = next;
      }
      pollFailures.current = 0;
      setOffline(false);
      const viewingDetails = modalRef.current?.type === 'task' && !stateRef.current?.access?.canEdit;
      if (
        savingRef.current ||
        (modalRef.current && !viewingDetails) ||
        recoveryOpenRef.current ||
        timelineBusyRef.current
      )
        return;
      if (next && (!stateRef.current || next.revision >= stateRef.current.revision)) {
        stateRef.current = next;
        inline.reconcile(next);
        setState(next);
      }
      deferredState.current = null;
      setError('');
      setWorkspaceMissing(false);
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !pageActive.current ||
        requestedWorkspace !== workspaceRef.current ||
        loading.current?.token !== token
      )
        return;
      pollFailures.current = Math.min(pollFailures.current + 1, 4);
      if (!stateRef.current)
        setError(
          failure instanceof Error && !(failure instanceof TypeError) && !(failure instanceof SyntaxError)
            ? failure.message
            : '서버에 연결하지 못했어요. 서버가 실행 중인지 확인하고 다시 시도해 주세요.',
        );
      else setOffline(true);
    } finally {
      if (loading.current?.token === token) loading.current = null;
    }
  }, [shareToken, demo, userId]);
  useEffect(() => {
    pageActive.current = true;
    if (demo) {
      const freshVisit = (event: PageTransitionEvent) => {
        if (event.persisted) location.reload();
      };
      window.addEventListener('pageshow', freshVisit);
      return () => {
        pageActive.current = false;
        demoHistory.current = [];
        clearTimeout(toastTimer.current);
        window.removeEventListener('pageshow', freshVisit);
      };
    }
    let timer: ReturnType<typeof setTimeout> | undefined,
      generation = 0,
      departing = false;
    pollFailures.current = 0;
    const stop = () => {
      generation++;
      clearTimeout(timer);
    };
    const poll = async (version: number) => {
      await load();
      if (version === generation && pageActive.current && !document.hidden) {
        timer = setTimeout(() => void poll(version), pollDelay(pollFailures.current));
      }
    };
    const visible = () => {
      stop();
      if (document.hidden) cancelLoad();
      else if (!departing) void poll(generation);
    };
    const hide = () => {
      pageActive.current = false;
      stop();
      cancelLoad();
    };
    const show = () => {
      departing = false;
      pageActive.current = true;
      visible();
    };
    // WebKit rejects fetches between beforeunload and pagehide while a slow
    // navigation is pending. Stop at navigation start, not only at pagehide.
    const leave = () => {
      departing = true;
      hide();
    };
    // A user can dismiss the unsaved-changes prompt. Browsers have no
    // navigation-cancel event; resume when they continue working in this page.
    const continueWorking = () => {
      if (departing && !document.hidden) show();
    };
    visible();
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('beforeunload', leave);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    window.addEventListener('pointerdown', continueWorking, true);
    window.addEventListener('keydown', continueWorking, true);
    return () => {
      pageActive.current = false;
      stop();
      cancelLoad();
      clearTimeout(toastTimer.current);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('beforeunload', leave);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      window.removeEventListener('pointerdown', continueWorking, true);
      window.removeEventListener('keydown', continueWorking, true);
    };
  }, [load, demo]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportOpen(false);
        setToolsOpen(false);
      }
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, []);

  const commit = async (data: Board, description: string, options: CommitOptions = {}) => {
    const { undo = false, restore = false } = options;
    const fail = (message: string, kind: 'retry' | 'access' | 'recovery' = 'retry') => {
      options.onFailure?.(kind === 'retry' ? { kind, message } : { kind });
      return false;
    };
    if (readOnly || !stateRef.current) return fail('편집 권한이 없어요.', 'access');
    if (savingRef.current) return fail('다른 저장이 진행 중이에요. 잠시 후 다시 시도해 주세요.');
    if (recoveryRef.current && !options.recoveryId) {
      setRecoveryOpen(true);
      return fail('보관된 초안을 먼저 확인해 주세요.', 'recovery');
    }
    const previous = stateRef.current,
      space = workspaceRef.current;
    const expectedRevision = options.expectedRevision ?? (modal ? modalRevision : previous.revision);
    const submitted = data;
    const original =
      options.base ??
      (options.recoveryId
        ? (recoveryRef.current?.base ?? previous.data)
        : modal
          ? (editBase.current ?? previous.data)
          : previous.data);
    savingRef.current = true;
    setSaving(true);
    try {
      try {
        // UI edits can leave the old plan temporarily referencing removed tasks or durations.
        // Reconcile those references before validation; imported backups stay strictly validated as-is.
        if (!undo && !restore) data = prepareEdit(previous.data, data);
        if (demo && !undo) validateLocalBoard(data);
      } catch (failure) {
        notify(
          failure instanceof Error ? failure.message : '일정을 조정할 수 없어요. 날짜와 배정을 확인해 주세요.',
          true,
        );
        return fail(failure instanceof Error ? failure.message : '일정 데이터를 확인해 주세요.');
      }
      let result: BoardState;
      if (demo) {
        const entry = demoHistory.current[0];
        if (undo && !entry) return false;
        const nextData = undo ? entry.data : data;
        let schedule: BoardState['schedule'];
        try {
          schedule = calculateSchedule(nextData);
        } catch (failure) {
          const message = failure instanceof Error ? failure.message : '일정 데이터를 확인해 주세요.';
          notify(message, true);
          return fail(message);
        }
        const updatedAt = new Date().toISOString();
        if (undo) demoHistory.current.shift();
        else
          demoHistory.current = [
            { data: previous.data, entry: { revision: previous.revision, description, createdAt: updatedAt } },
            ...demoHistory.current,
          ].slice(0, 50);
        result = {
          ...previous,
          revision: previous.revision + 1,
          data: nextData,
          schedule,
          updatedAt,
          history: demoHistory.current.map(h => h.entry),
        };
      } else {
        const response = await fetch(scheduleUrl(undo ? '/api/undo' : '/api/state', workspaceRef.current, shareToken), {
          method: undo ? 'POST' : 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            undo
              ? { revision: expectedRevision }
              : { revision: expectedRevision, data, description: Array.from(description).slice(0, 200).join('') },
          ),
        });
        const payload = await response.json();
        result = payload;
        deferredState.current = null;
        stateTag.current = null;
        if (response.status === 409) {
          setState(payload.state);
          stateRef.current = payload.state;
          if (options.onConflict) {
            options.onConflict();
            return false;
          }
          setModal(null);
          modalRef.current = null;
          quickUndo.clear(space);
          if (undo) notify('다른 사람이 먼저 수정해 되돌리지 않았어요. 최신 변경 내역을 확인해 주세요.', true);
          else {
            const draft: RecoveryDraft =
              options.recoveryId && recoveryRef.current
                ? recoveryRef.current
                : {
                    id: uid(),
                    workspace: space,
                    base: original,
                    data: submitted,
                    description,
                    intent: options.intent,
                    restore,
                    uncertain:
                      uncertainSave.current?.space === space && uncertainSave.current.revision === expectedRevision
                        ? uncertainSave.current.prepared
                        : undefined,
                  };
            keepRecovery(draft, space);
            setRecoveryOpen(true);
            clearTimeout(toastTimer.current);
            setToast(null);
          }
          return fail('보관된 초안을 확인해 주세요.', 'recovery');
        }
        if (!response.ok) {
          if ([401, 403, 404].includes(response.status)) {
            discardPrivateDraft();
            lockTimeline(false);
            setAccessEpoch(n => n + 1);
            stateTag.current = null;
            setAccessNotice(
              '편집 권한을 확인할 수 없어 입력과 보관된 초안을 저장하지 않고 정리했어요. 공유 또는 로그인 상태를 확인해 주세요.',
            );
            const denied = {
              ...previous,
              access: previous.access ? { ...previous.access, canEdit: false, editorSession: false } : undefined,
            };
            stateRef.current = denied;
            setState(denied);
            setTimeout(() => void load(), 0);
          }
          const message = payload.error || '저장하지 못했어요. 다시 시도해 주세요.';
          notify(message, true);
          return fail(message, [401, 403, 404].includes(response.status) ? 'access' : 'retry');
        }
      }
      const shifted = previous.data.tasks.filter(
        t =>
          result.schedule[t.id] &&
          previous.schedule[t.id] &&
          previous.schedule[t.id].dates.join() !== result.schedule[t.id].dates.join(),
      ).length;
      const added = result.data.tasks.filter((t: Task) => !previous.data.tasks.some(old => old.id === t.id));
      if (added.length) {
        setQuery('');
        setPersonFilter('all');
        setCollapsed(previous => {
          const next = new Set(previous);
          added.forEach((t: Task) => next.delete(t.categoryId));
          taskTree(result.data)
            .filter(row => added.some(t => t.id === row.task.id))
            .forEach(row => row.ancestors.forEach(id => next.delete(taskCollapseKey(id))));
          next.delete('__unassigned');
          return next;
        });
      } else if (
        personFilter !== 'all' &&
        result.data.tasks.some((t: Task) => {
          const old = previous.data.tasks.find(previous => previous.id === t.id);
          const changed =
            old && (hasAssignment(old) !== hasAssignment(t) || old.assigneeIds.join() !== t.assigneeIds.join());
          return (
            changed && !(personFilter === '__unassigned' ? !hasAssignment(t) : t.assigneeIds.includes(personFilter))
          );
        })
      )
        setPersonFilter('all');
      uncertainSave.current = null;
      setState(result);
      stateRef.current = result;
      setOffline(false);
      if (!demo && !undo && !Object.keys(previous.schedule).length && Object.keys(result.schedule).length) {
        const [taskId, first] = Object.entries(result.schedule)[0];
        setRangeStart(first.start.slice(0, 7) + '-01');
        setQuery('');
        setPersonFilter('all');
        setCollapsed(new Set());
        setSearchCollapsed(new Set());
        setNavigation({ token: ++navigationToken.current, target: { taskId, date: first.start, reveal: true } });
      }
      if (undo) quickUndo.undone(space, result, Boolean(options.quickUndo));
      else quickUndo.saved(space, expectedRevision ?? previous.revision, result, description);
      if (options.recoveryId) {
        keepRecovery(null, space);
        setRecoveryOpen(false);
      }
      notify(
        undo
          ? '이전 변경 사항을 되돌렸어요.'
          : (options.successMessage ??
              (demo
                ? `체험 일정에 반영했어요.${shifted ? ` ${shifted}개 업무의 일정이 조정됐어요.` : ''} 새로고침하면 초기화돼요.`
                : shifted
                  ? `저장했어요. ${shifted}개 업무의 일정이 자동으로 조정됐어요.`
                  : '변경 사항을 저장했어요.')),
        false,
        undo ? undefined : result.revision,
      );
      return true;
    } catch {
      if (!undo) uncertainSave.current = { space, revision: expectedRevision ?? previous.revision, prepared: data };
      setOffline(true);
      const message = '저장 결과를 확인하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.';
      notify(message, true);
      return fail(message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const undoLatest = async () => {
    if (
      projectBusy ||
      readOnly ||
      !quickUndo.available ||
      savingRef.current ||
      modalRef.current ||
      recoveryRef.current ||
      timelineBusyRef.current ||
      !stateRef.current
    )
      return;
    await commit(stateRef.current.data, '', { undo: true, quickUndo: true, expectedRevision: quickUndo.revision });
  };
  const undoAction = useRef(undoLatest);
  undoAction.current = undoLatest;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'z')
        return;
      const target = event.target as HTMLElement;
      if (
        target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]') ||
        modalRef.current ||
        recoveryRef.current ||
        timelineBusyRef.current ||
        savingRef.current
      )
        return;
      event.preventDefault();
      void undoAction.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  if (!state)
    return (
      <div className="boot-screen">
        <div className="brand-mark">
          <span />
          <span />
          <span />
        </div>
        <h1>모아</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button
              className="button primary"
              onClick={() => {
                if (workspaceMissing) location.assign('/app');
                else {
                  setError('');
                  void load();
                }
              }}
            >
              {workspaceMissing ? '내 공간으로 이동' : '다시 연결'}
            </button>
          </>
        ) : (
          <>
            <LoaderCircle className="spin" size={22} />
            <p>팀의 일정을 불러오고 있어요.</p>
          </>
        )}
      </div>
    );
  const board = state.data;
  if (state.scheduleWarning)
    return (
      <ScheduleRecovery
        state={state}
        workspace={workspaceId}
        share={shareToken}
        manage={onShare}
        refresh={() => {
          stateTag.current = null;
          void load();
        }}
      />
    );
  const changeOverlapMode = async (enabled: boolean) => {
    if (savingRef.current || timelineBusyRef.current) return;
    setOverlapPending(enabled);
    try {
      await commit(setOverlapMode(board, enabled), enabled ? '겹치기 허용' : '겹치기 해제 · 일정 자동 조정', {
        intent: { kind: 'overlap', enabled },
      });
    } catch {
      notify('날짜 범위 안에 일정을 배치할 수 없어 설정을 변경하지 못했어요.', true);
    } finally {
      setOverlapPending(null);
    }
  };
  const matchedTasks = board.tasks.filter(
    t =>
      (personFilter === 'all' ||
        (personFilter === '__unassigned' ? !hasAssignment(t) && !t.milestone : t.assigneeIds.includes(personFilter))) &&
      (!query.trim() ||
        `${t.title} ${t.code} ${board.categories.find(c => c.id === t.categoryId)?.name} ${personNames(board, t.assigneeIds, ' ')}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())),
  );
  const matchedIds = new Set(matchedTasks.map(task => task.id));
  const hierarchy = taskTree(board);
  const visibleIds = new Set(
    hierarchy.filter(row => matchedIds.has(row.task.id)).flatMap(row => [row.task.id, ...row.ancestors]),
  );
  const tasks =
    view === 'timeline' ? hierarchy.filter(row => visibleIds.has(row.task.id)).map(row => row.task) : matchedTasks;
  const filteredPerson = board.people.some(p => p.id === personFilter) ? personFilter : undefined;
  const sortedLeaves = [...board.leaves].sort((a, b) => a.start.localeCompare(b.start));
  const activeLeaves = board.leaves.filter(l => l.end >= today());
  const toggle = async (id: string) => {
    if (await inline.leave()) (query.trim() ? setSearchCollapsed : setCollapsed)(previous => toggled(previous, id));
  };
  const moveMonth = (amount: number) => {
    const date = day(visibleMonths.start);
    date.setDate(1);
    date.setMonth(date.getMonth() + amount * timelineScale(zoom).step);
    if (date.getFullYear() >= 2000 && date.getFullYear() <= 2100) {
      setRangeStart(iso(date));
      setNavigation({
        token: ++navigationToken.current,
        position: { left: 0, top: document.querySelector('.timeline')?.scrollTop ?? 0 },
      });
    }
  };
  const jumpToTask = (target: ScheduleFocus) => {
    const task = board.tasks.find(t => t.id === target.taskId);
    if (!task) return;
    if (target.reveal) {
      if (originView.current && modal?.type === 'personSchedule') originView.current.jumped = true;
      setQuery('');
      if (personFilter !== 'all' && personFilter !== target.personId) setPersonFilter('all');
    }
    const expand = (previous: Set<string>) => {
      const next = new Set(previous);
      next.delete(task.categoryId);
      hierarchy.find(row => row.task.id === task.id)?.ancestors.forEach(id => next.delete(taskCollapseKey(id)));
      task.assigneeIds.forEach(id => next.delete(id));
      next.delete('__unassigned');
      return next;
    };
    if (!query.trim() || target.reveal) setCollapsed(expand);
    setSearchCollapsed(expand);
    const days = timelineDays(rangeStart, today(), timelineScale(zoom).months);
    if (target.date < rangeStart || target.date > days.at(-1)!) setRangeStart(target.date.slice(0, 7) + '-01');
    setNavigation({ token: ++navigationToken.current, target });
  };
  const closePersonAdjustment = (saved = false) => {
    if (savingRef.current) return;
    const origin = originView.current;
    if (!saved && origin?.jumped) {
      setRangeStart(origin.start);
      setQuery(origin.query);
      setPersonFilter(origin.personFilter);
      setView(origin.view);
      setZoom(origin.zoom);
      setCollapsed(origin.collapsed);
      setNavigation({ token: ++navigationToken.current, position: { left: origin.left, top: origin.top } });
    }
    originView.current = null;
    setModal(null);
    modalRef.current = null;
    setTimeout(() => void load(), 0);
  };
  const exportCSV = () => {
    saveFile(`${board.name}_일정_${today()}.csv`, scheduleCSV(board, state.schedule), 'text/csv;charset=utf-8');
    setExportOpen(false);
    notify('전체 일정을 CSV로 내보냈어요.');
  };
  const common = {
    board,
    commit,
    saving,
    onClose: () => {
      if (!savingRef.current) {
        setModal(null);
        setTimeout(() => void load(), 0);
      }
    },
  };
  const leaveOpenCell = () => inline.leave();
  const prepareBaseline = async () => {
    if (!(await leaveOpenCell())) throw new Error('열린 업무 칸을 저장하거나 Esc로 취소한 뒤 기준선을 저장해 주세요.');
    const frame = stateRef.current;
    if (!frame || savingRef.current || (!demo && !frame.access?.canEdit))
      throw new Error('일정 저장과 편집 권한을 확인한 뒤 기준선을 다시 저장해 주세요.');
    return frame;
  };
  const prepareTutorial = async (step: TutorialStepId | null) => {
    if (!demo || !(await leaveOpenCell()) || savingRef.current) return false;
    const state = stateRef.current;
    if (!state) return false;
    const board = state.data;
    // Ending help must not reset the view or discard an open form.
    if (step === null) {
      setTutorialStep(null);
      return true;
    }
    const tab = step === 'overview' ? 'schedule' : step ? (tutorialTab(step) ?? projectTab) : projectTab;
    if (projectBusy && tab !== projectTab) return false;
    setTutorialStep(step);
    setProjectTab(tab);
    clearTimeout(toastTimer.current);
    setToast(null);
    setToolsOpen(false);
    setExportOpen(false);
    if (tab !== 'schedule') {
      setModal(null);
      return true;
    }
    originView.current = null;
    setQuery('');
    setPersonFilter('all');
    setView('timeline');
    setCollapsed(new Set());
    setSearchCollapsed(new Set());
    setRangeStart(tutorialDate(step, state).slice(0, 7) + '-01');
    setZoom(42);
    setTutorialEpoch(n => n + 1);
    const mode =
      step === 'shift-people' ? 'reserve' : step === 'shift-dates' ? 'shift' : step === 'leave-dates' ? 'leave' : null;
    if (mode) {
      const current = modal?.type === 'personSchedule' ? tutorialAdjustment : null;
      const compatible = current && (current.mode === mode || (step === 'shift-people' && current.mode === 'shift'));
      editBase.current = board;
      setModalRevision(state.revision);
      setModal({
        type: 'personSchedule',
        tab: mode,
        personId: current?.personId,
        personIds: current?.personIds,
        ...(compatible
          ? { initialDraft: { ...current, phase: current.phase === 'selecting' ? 'idle' : current.phase } }
          : {}),
      });
    } else setModal(null);
    return true;
  };

  return (
    <InlineEditingContext.Provider value={inline}>
      <div
        className={`planner-shell ${readOnly ? 'read-only' : ''} ${timelineBusy ? 'editing-schedule' : ''} ${infoColumn.active ? 'resizing-info' : ''}`}
        data-info-layout={infoColumn.layout}
        style={{ '--info-width': `${infoColumn.width}px` } as CSSProperties}
      >
        <WorkspaceEditing
          workspace={workspaceId}
          share={shareToken}
          access={state.access}
          disabled={saving || timelineBusy || Boolean(modal || recovery)}
          manage={onShare}
        />
        {
          // All tabs view the same schedule; legacy documents stay with the owner.
          <nav className="project-tabs" role="tablist" aria-label="프로젝트 보기">
            {(
              [
                ['schedule', '일정'],
                ['wbs', 'WBS'],
                ['workload', '인력·공수'],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                role="tab"
                aria-selected={projectTab === tab}
                disabled={projectBusy || (saving && !inline.active) || timelineBusy || Boolean(modal || recovery)}
                onClick={async () => {
                  if (!(await leaveOpenCell())) return;
                  setProjectTab(tab);
                  setToast(null);
                  setExportOpen(false);
                  setToolsOpen(false);
                }}
              >
                {label}
              </button>
            ))}
            {projectBusy && (
              <small>
                {documentBusy
                  ? '입력·작업을 마치거나 열린 비교·미리보기를 닫은 뒤 이동하세요.'
                  : '변경을 저장하거나 취소한 뒤 이동하세요.'}
              </small>
            )}
          </nav>
        }
        <DemoTutorial
          enabled={demo}
          tab={projectTab}
          signals={tutorialSignals}
          state={state}
          adjustment={tutorialAdjustment}
          modalOpen={Boolean(modal)}
          busy={saving && !inline.active}
          pendingChanges={projectBusy}
          prepare={prepareTutorial}
          leave={leaveOpenCell}
        />
        <header className="planner-header" hidden={projectTab !== 'schedule'} inert={timelineBusy}>
          <div className="workspace-control">
            <div className="workspace-title" aria-label={`워크스페이스: ${board.name}`}>
              <span className="brand-mark">
                <span />
                <span />
                <span />
              </span>
              <strong>{board.name}</strong>
            </div>
          </div>
          <div className="planner-header-actions">
            {!readOnly && (
              <button
                className="icon-button quick-undo"
                aria-label="내 변경 되돌리기"
                title={
                  quickUndo.available
                    ? `${quickUndo.description} · 되돌리기 (Ctrl/Cmd+Z)`
                    : '바로 되돌릴 내 변경이 없어요'
                }
                disabled={!quickUndo.available || saving || Boolean(modal || recovery) || timelineBusy}
                onClick={() => void undoLatest()}
              >
                <Undo2 size={16} />
              </button>
            )}
            {readOnly && <span className="read-only-label">읽기 전용</span>}
            <span className={`sync-status ${offline ? 'offline' : ''}`}>
              {saving ? (
                <LoaderCircle className="spin" size={14} />
              ) : offline ? (
                <Activity size={14} />
              ) : (
                <CloudCheck size={15} />
              )}
              {saving ? '저장 중' : offline ? '연결 끊김' : readOnly ? '최신 일정' : demo ? '임시 체험' : '저장됨'}
            </span>
            {!readOnly && (
              <>
                <button
                  className="button compact-action members-button"
                  aria-label="담당자 관리"
                  title="워크스페이스 담당자 관리"
                  onClick={() => openModal({ type: 'team' })}
                >
                  <Users size={15} />
                  <span>담당자 {board.people.length}</span>
                </button>
                <button
                  className="button compact-action"
                  aria-label="담당자 일정 조정"
                  title="담당자별 비워 두기 · 전체 미루기"
                  onClick={() => openModal({ type: 'personSchedule', personId: filteredPerson })}
                >
                  <CalendarClock size={15} />
                  <span>일정 조정</span>
                </button>
                <button
                  className="button compact-action"
                  aria-label="휴가 등록"
                  title="휴가 등록"
                  onClick={() => openModal({ type: 'personSchedule', tab: 'leave', personId: filteredPerson })}
                >
                  <Coffee size={15} />
                  <span>휴가 등록</span>
                </button>
                <button className="button primary" onClick={() => openModal({ type: 'task' })}>
                  <Plus size={16} />
                  업무 추가
                </button>
                <div className="planner-tools">
                  <button
                    className="icon-button"
                    aria-label="일정표 메뉴"
                    title="일정표 메뉴"
                    aria-expanded={toolsOpen}
                    onClick={() => {
                      setToolsOpen(!toolsOpen);
                      setExportOpen(false);
                    }}
                  >
                    <MoreHorizontal size={20} />
                  </button>
                  {toolsOpen && (
                    <>
                      <div className="dropdown-dismiss" onClick={() => setToolsOpen(false)} />
                      <div className="dropdown">
                        <button onClick={() => openModal({ type: 'team' })}>
                          <Users size={15} />
                          팀원 관리
                        </button>
                        <button onClick={() => openModal({ type: 'leaves' })}>
                          <Coffee size={15} />
                          휴가 관리<span className="menu-count">{activeLeaves.length}</span>
                        </button>
                        <button onClick={() => openModal({ type: 'settings' })}>
                          <Settings2 size={15} />
                          프로젝트 설정
                        </button>
                        <div className="dropdown-rule" />
                        <button onClick={() => openModal({ type: 'history' })}>
                          <History size={15} />
                          변경 내역
                        </button>
                        {state.access?.canShare && (
                          <button
                            onClick={() => {
                              setToolsOpen(false);
                              onShare();
                            }}
                          >
                            <Link size={15} />
                            공유하기
                          </button>
                        )}
                        <button onClick={() => openModal({ type: 'help' })}>
                          <CircleHelp size={15} />
                          사용 안내
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
            {state.access?.isOwner && (
              <button className="button compact-action" aria-label="공유" onClick={onShare}>
                <Link size={15} />
                <span>공유</span>
              </button>
            )}
          </div>
        </header>
        {accessNotice && (
          <p className="access-notice" role="status">
            {accessNotice}
          </p>
        )}
        <main className="planner-main" hidden={projectTab !== 'schedule'} aria-label={`${board.name} 타임라인`}>
          <div className="planner-toolbar" inert={timelineBusy}>
            <div className="toolbar-left">
              <div className="month-nav">
                <button
                  className="icon-button"
                  aria-label={zoom === 2 ? '이전 분기' : '이전 달'}
                  onClick={() => moveMonth(-1)}
                >
                  <ChevronLeft size={17} />
                </button>
                <strong aria-label="화면에 보이는 월">
                  {day(visibleMonths.start).getFullYear()}년 {day(visibleMonths.start).getMonth() + 1}월
                  {visibleMonths.end !== visibleMonths.start &&
                    `–${visibleMonths.end.slice(0, 4) !== visibleMonths.start.slice(0, 4) ? day(visibleMonths.end).getFullYear() + '년 ' : ''}${day(visibleMonths.end).getMonth() + 1}월`}
                </strong>
                <button
                  className="icon-button"
                  aria-label={zoom === 2 ? '다음 분기' : '다음 달'}
                  onClick={() => moveMonth(1)}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
              <button
                className="button small today-button"
                onClick={() => {
                  setRangeStart(today().slice(0, 7) + '-01');
                  setTodayScroll(n => n + 1);
                }}
              >
                오늘
              </button>
              <span className="toolbar-divider" />
              <select
                className="view-select"
                aria-label="시간 눈금"
                value={zoom}
                onChange={e => changeZoom(Number(e.target.value))}
              >
                <option value={42}>일 단위</option>
                <option value={26}>축소 보기</option>
                <option value={60}>크게 보기</option>
                <option value={12}>주</option>
                <option value={4}>월</option>
                <option value={2}>분기</option>
              </select>
              {timelineScale(zoom).unit !== 'day' && (
                <span className="scale-hint" role="note">
                  날짜를 끌어 바꾸려면 일 단위 눈금으로 바꾸세요
                </span>
              )}
              <select
                className="filter-select grouping-select"
                aria-label="업무 그룹"
                value={view}
                onChange={e => changeView(e.target.value as typeof view)}
              >
                <option value="timeline">카테고리별</option>
                <option value="people">담당자별</option>
              </select>
              <select
                className="filter-select bar-color-select"
                aria-label="막대 색"
                value={barColor}
                onChange={e => setBarColor(e.target.value as typeof barColor)}
              >
                <option value="person">담당자 색</option>
                <option value="status">상태 색</option>
              </select>
            </div>
            <div className="planner-filters">
              {!readOnly && (
                <label
                  className="overlap-toggle"
                  title={
                    board.allowOverlap
                      ? '같은 담당자의 일정을 겹쳐 배치합니다. 해제하면 겹친 업무를 순서대로 조정합니다.'
                      : '같은 담당자의 일정을 자동으로 조정합니다. 체크하면 겹쳐 배치할 수 있습니다.'
                  }
                >
                  <input
                    type="checkbox"
                    checked={overlapPending ?? Boolean(board.allowOverlap)}
                    disabled={saving || timelineBusy || Boolean(recovery)}
                    onChange={e => void changeOverlapMode(e.target.checked)}
                  />
                  겹치기 허용
                </label>
              )}
              <div className="search-box">
                <Search size={15} />
                <input
                  aria-label="업무 검색"
                  placeholder="업무명, 코드 검색"
                  value={queryInput}
                  aria-describedby={queryInput !== query ? 'search-filter-pending' : undefined}
                  onChange={e => changeQuery(e.target.value)}
                />
                {queryInput && (
                  <button className="icon-button" aria-label="검색 지우기" onClick={() => changeQuery('')}>
                    <X size={12} />
                  </button>
                )}
              </div>
              <select
                className="filter-select"
                aria-label="담당자 필터"
                value={personFilter}
                onChange={e => changePersonFilter(e.target.value)}
              >
                <option value="all">모든 담당자</option>
                <option value="__unassigned">미배정 업무</option>
                {board.people.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                className="icon-button"
                onClick={async () => {
                  if (!(await leaveOpenCell())) return;
                  (query.trim() ? setSearchCollapsed : setCollapsed)(
                    effectiveCollapsed.size
                      ? new Set()
                      : new Set(
                          view === 'people'
                            ? [...board.people.map(p => p.id), '__unassigned', '__milestones']
                            : board.categories.map(c => c.id),
                        ),
                  );
                }}
                title={effectiveCollapsed.size ? '모두 펼치기' : '모두 접기'}
                aria-label={effectiveCollapsed.size ? '모두 펼치기' : '모두 접기'}
              >
                <ChevronDown size={15} className={effectiveCollapsed.size ? 'rotated' : ''} />
              </button>
              <div className="export-wrap">
                <button
                  className="icon-button"
                  aria-label="내보내기"
                  title={exporting ? '엑셀 만드는 중…' : '내보내기'}
                  aria-busy={exporting}
                  onClick={() => {
                    setExportOpen(!exportOpen);
                    setToolsOpen(false);
                  }}
                  aria-expanded={exportOpen}
                >
                  {exporting ? <LoaderCircle className="spin" size={16} /> : <ArrowDownToLine size={16} />}
                </button>
                {exportOpen && (
                  <>
                    <div className="dropdown-dismiss" onClick={() => setExportOpen(false)} />
                    <div className="dropdown">
                      <button
                        disabled={exporting}
                        onClick={() => {
                          exportExcel({ board, schedule: state.schedule, exportedOn: today() });
                          setExportOpen(false);
                        }}
                      >
                        {exporting ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />}
                        <span>
                          {exporting ? '엑셀 만드는 중…' : '일정 엑셀 다운로드'}
                          <small>색상 일정표·전체 업무 목록 (.xlsx)</small>
                        </span>
                      </button>
                      <button onClick={exportCSV}>
                        <Download size={15} />
                        <span>
                          일정 CSV 다운로드<small>구글 시트·엑셀에서 열기</small>
                        </span>
                      </button>
                      <button
                        onClick={() => {
                          saveBoardBackup(board);
                          setExportOpen(false);
                        }}
                      >
                        <Download size={15} />
                        <span>
                          일정 전체 데이터 백업<small>일정·팀원·휴가·설정 JSON (문서 별도)</small>
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
          {queryInput !== query && (
            <p id="search-filter-pending" className="search-filter-notice" role="status">
              입력 중인 칸이 있어 검색 결과 적용을 기다리고 있어요. 칸을 저장하거나 Esc로 취소하면 입력한 검색어를
              적용해요.
            </p>
          )}
          {!readOnly && recovery && !recoveryOpen && (
            <div className="recovery-banner">
              <span>
                {recoveryStored
                  ? '저장하지 못한 초안이 이 탭에 보관되어 있어요.'
                  : '초안은 현재 화면에만 남아 있어요. 새로고침 전에 복사해 주세요.'}
              </span>
              <button className="button small" onClick={() => setRecoveryOpen(true)}>
                초안 다시 열기
              </button>
            </div>
          )}
          {!demo && !readOnly && !Object.keys(state.schedule).length && (
            <section className="workspace-start" aria-label="첫 일정 만들기">
              <strong>첫 일정을 만들어 볼까요?</strong>
              <span>담당자와 업무를 준비한 뒤, 업무 행에서 날짜를 배정하세요.</span>
              <div>
                <button className="button" onClick={() => openModal({ type: 'team' })}>
                  {board.people.length ? '✓ 담당자 준비됨 · 관리' : '1. 담당자 추가'}
                </button>
                <button className="button" onClick={() => openModal({ type: 'task' })}>
                  {board.tasks.length ? '✓ 업무 준비됨 · 추가' : '2. 첫 업무 작성'}
                </button>
                <button
                  className="button primary"
                  disabled={!board.people.length || !board.tasks.length}
                  onClick={e => {
                    const task = board.tasks.find(t => !summaryIds(board).has(t.id) && !t.milestone);
                    if (!task) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    openModal({ type: 'assignment', task, anchor: { x: rect.left, y: rect.bottom, top: rect.top } });
                  }}
                >
                  3. 담당자와 기간 배정
                </button>
              </div>
            </section>
          )}
          <div className="timeline-area">
            <Timeline
              barColor={barColor}
              displayed={projectTab === 'schedule'}
              visibleDates={visibleDates}
              onAdjustmentChange={demo ? setTutorialAdjustment : undefined}
              reorderEnabled={view === 'timeline' && !query.trim() && personFilter === 'all' && !modal}
              readOnly={readOnly}
              editProgress={(task, anchor) => openModal({ type: 'progress', task, anchor })}
              initialPosition={initialPosition}
              recordPosition={recordPosition}
              navigation={navigation}
              jumpToTask={jumpToTask}
              personAdjustment={modal?.type === 'personSchedule' ? modal : undefined}
              closePersonAdjustment={closePersonAdjustment}
              rangeAssign={(task, range, anchor) => openModal({ type: 'rangeAssignment', task, range, anchor })}
              selectedRange={modal?.type === 'rangeAssignment' ? modal.range : undefined}
              key={demo ? `${workspaceId}:${tutorialEpoch}` : `${workspaceId}:${accessEpoch}`}
              board={board}
              schedule={state.schedule}
              tasks={tasks}
              start={rangeStart}
              zoom={zoom}
              groupBy={view === 'people' ? 'person' : 'category'}
              collapsed={effectiveCollapsed}
              toggle={toggle}
              edit={task => openModal({ type: 'task', task })}
              assign={(task, anchor) => openModal({ type: 'assignment', task, anchor })}
              add={(categoryId, parentId) => openModal({ type: 'task', categoryId, parentId })}
              scrollToToday={todayScroll}
              commit={commit}
              saving={saving || Boolean(recovery)}
              lock={lockTimeline}
              editDay={(date, anchor) => openModal({ type: 'day', date, anchor })}
              editVacation={(date, anchor) => openModal({ type: 'vacationDay', date, anchor })}
            />
            <div
              className="info-column-resizer"
              role="separator"
              aria-label="업무 영역 너비 조절"
              aria-orientation="vertical"
              aria-valuemin={infoColumn.minimum}
              aria-valuemax={infoColumn.maximum}
              aria-valuenow={infoColumn.width}
              aria-valuetext={`${infoColumn.width}픽셀`}
              aria-disabled={!infoColumn.active && (saving || timelineBusy || Boolean(modal || recovery))}
              tabIndex={saving || Boolean(modal || recovery) ? -1 : 0}
              title="드래그하여 업무 영역 너비 조절 · 방향키로 조절 · 더블클릭하면 기본 너비"
              {...infoColumn.handleProps}
            />
          </div>
          <footer className="planner-statusbar">
            <span>
              {tasks.length}개 업무<span className="footer-separator">·</span>주말 제외
            </span>
            {barColor === 'status' && (
              <span className="status-legend" aria-label="막대 색 범례">
                {(['todo', 'doing', 'done'] as const).map(status => (
                  <span key={status}>
                    <span className="status-legend-swatch" style={{ background: statusColors[status] }} />
                    {statusLabels[status]}
                  </span>
                ))}
              </span>
            )}
            <div className="person-legend" hidden={barColor === 'status'}>
              {board.people.map(p => (
                <button
                  className={personFilter === p.id ? 'legend-selected' : ''}
                  key={p.id}
                  onClick={async () => {
                    if (await leaveOpenCell()) setPersonFilter(personFilter === p.id ? 'all' : p.id);
                  }}
                >
                  <span className="person-dot" style={{ background: p.color }} />
                  {p.name}
                </button>
              ))}
            </div>
            <span className="statusbar-legend">
              <span className="today-legend" />
              오늘
              <span className="leave-legend" />
              휴가 / 휴무
            </span>
          </footer>
        </main>
        {/* Saving is not a permission change: WorkloadPanel cancels drafts when canEdit becomes false.
            Its own busy state and commit's savingRef guard serialize saves without clearing either panel. */}
        {projectTab !== 'schedule' && (
          <div className="project-panel-container" ref={projectPanelRef}>
            {projectTab === 'wbs' ? (
              <WbsTable
                state={state}
                canEdit={!readOnly && !recovery}
                saving={saving}
                collapsed={collapsed}
                toggle={id => setCollapsed(previous => toggled(previous, id))}
                openTask={task => openModal({ type: 'task', task })}
                addTask={(categoryId, parentId) => openModal({ type: 'task', categoryId, parentId })}
                importWbs={() => {
                  void leaveOpenCell().then(ok => {
                    if (ok) openModal({ type: 'wbsImport' });
                  });
                }}
                assign={(task, anchor) => openModal({ type: 'assignment', task, anchor })}
                exportWbs={() => exportExcel({ board, schedule: state.schedule, exportedOn: today(), kind: 'wbs' })}
                exporting={exporting}
                legacy={
                  demo || state.access?.isOwner ? (
                    <>
                      <LegacyDocuments
                        label="기준선"
                        detail="제출 시점 보관 · 현재 일정과 비교 · 엑셀 · 공유"
                        busy={baselineBusy}
                        className="baseline-disclosure"
                      >
                        <BaselinePanel
                          key={`${workspaceId}:${accessEpoch}`}
                          workspace={workspaceId}
                          state={state}
                          canEdit={!readOnly && !recovery}
                          busyChanged={setBaselineBusy}
                          demoStore={demoDocuments}
                          prepare={prepareBaseline}
                        />
                      </LegacyDocuments>
                      {!demo && state.access?.isOwner && (
                        <LegacyDocuments
                          label="이전 WBS 문서"
                          busyLabel="문서 작업을 마치거나 비교·미리보기를 닫은 뒤 접어 주세요."
                          detail="예전에 만든 WBS 문서의 조회·엑셀·공유 링크"
                          busy={documentBusy}
                        >
                          <ProjectPanel
                            key={`${workspaceId}:${accessEpoch}`}
                            unit={workloadUnit}
                            setUnit={setWorkloadUnit}
                            tab={projectTab}
                            workspace={workspaceId}
                            state={state}
                            canEdit={!readOnly && !recovery}
                            commit={commit}
                            busyChanged={setDocumentBusy}
                            focus={(taskId, personId, date) => {
                              setProjectTab('schedule');
                              jumpToTask({ taskId, personId, date, reveal: true });
                            }}
                          />
                        </LegacyDocuments>
                      )}
                    </>
                  ) : null
                }
              />
            ) : (
              <ProjectPanel
                key={`${workspaceId}:${accessEpoch}`}
                unit={workloadUnit}
                setUnit={setWorkloadUnit}
                tab={projectTab}
                activity={demo ? tutorialActivity : undefined}
                workspace={workspaceId}
                state={state}
                canEdit={!readOnly && !recovery}
                commit={commit}
                busyChanged={setDocumentBusy}
                focus={(taskId, personId, date) => {
                  setProjectTab('schedule');
                  jumpToTask({ taskId, personId, date, reveal: true });
                }}
              />
            )}
          </div>
        )}
        {modal?.type === 'wbsImport' && (
          <WbsImportDialog
            key={`${workspaceId}:${accessEpoch}`}
            state={state}
            commit={commit}
            saving={saving}
            close={common.onClose}
          />
        )}
        {modal?.type === 'leaves' && (
          <Dialog
            title="휴가 관리"
            subtitle="휴가를 표시하고, 일정도 함께 조정할지 선택할 수 있어요."
            onClose={common.onClose}
          >
            <div className="form-body">
              <button
                className="button"
                onClick={() => openModal({ type: 'personSchedule', tab: 'leave', personId: filteredPerson })}
              >
                <Plus size={15} />
                휴가 등록
              </button>
              {sortedLeaves.length ? (
                <div className="leave-list">
                  {sortedLeaves.map(l => {
                    const person = board.people.find(p => p.id === l.personId)!;
                    return (
                      <button
                        className="leave-card"
                        key={l.id}
                        onClick={() =>
                          openModal({
                            type: 'personSchedule',
                            tab: 'leave',
                            personId: l.personId,
                            start: l.start,
                            end: l.end,
                            editingId: l.id,
                          })
                        }
                      >
                        <span className="avatar large" style={{ background: person.color + '22', color: person.color }}>
                          {person.name.slice(-2)}
                        </span>
                        <div>
                          <strong>
                            {person.name}
                            <span>
                              {l.label}
                              {l.reschedule === false ? ' · 일정 유지' : ''}
                            </span>
                          </strong>
                          <p>
                            {l.start} <span>→</span> {l.end}
                          </p>
                        </div>
                        <ChevronRight size={16} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="simple-empty">
                  <Coffee size={26} />
                  <p>등록된 휴가가 없어요.</p>
                </div>
              )}
            </div>
          </Dialog>
        )}
        {modal?.type === 'day' && <DayKindPopover {...common} date={modal.date} anchor={modal.anchor} />}
        {modal?.type === 'vacationDay' && (
          <VacationPopover
            {...common}
            editLeave={leave =>
              openModal({
                type: 'personSchedule',
                tab: 'leave',
                personId: leave.personId,
                start: leave.start,
                end: leave.end,
                editingId: leave.id,
              })
            }
            date={modal.date}
            anchor={modal.anchor}
          />
        )}
        {modal?.type === 'rangeAssignment' && (
          <RangeAssignmentPopover
            {...common}
            schedule={state.schedule}
            task={modal.task}
            range={modal.range}
            anchor={modal.anchor}
            reserve={personIds =>
              openModal({
                type: 'personSchedule',
                personIds,
                personId: personIds?.[0],
                start: modal.range.start,
                end: modal.range.end,
              })
            }
          />
        )}
        {modal?.type === 'assignment' && (
          <AssignmentPopover {...common} schedule={state.schedule} task={modal.task} anchor={modal.anchor} />
        )}
        {modal?.type === 'progress' && <ProgressPopover {...common} task={modal.task} anchor={modal.anchor} />}
        {modal?.type === 'task' &&
          ((readOnly || recovery) && modal.task ? (
            <TaskDetails
              task={board.tasks.find(task => task.id === modal.task!.id)}
              originalTitle={modal.task.title}
              board={board}
              schedule={state.schedule}
              close={common.onClose}
            />
          ) : (
            <TaskForm {...common} task={modal.task} categoryId={modal.categoryId} parentId={modal.parentId} />
          ))}
        {modal?.type === 'team' && <TeamForm {...common} />}
        {modal?.type === 'settings' && <SettingsForm {...common} />}
        {modal?.type === 'history' && (
          <Dialog
            title="변경 내역"
            subtitle="팀에서 최근 변경한 내용을 확인하세요. 가장 최근 변경부터 되돌릴 수 있어요."
            onClose={common.onClose}
          >
            <div className="form-body">
              {state.history.length ? (
                <div className="history-list">
                  {state.history.map((h, i) => (
                    <div key={h.revision}>
                      <span className="history-dot">
                        <History size={14} />
                      </span>
                      <div>
                        <strong>{h.description}</strong>
                        <small>{new Date(h.createdAt).toLocaleString('ko-KR')}</small>
                      </div>
                      {i === 0 && (
                        <button
                          className="button small"
                          disabled={saving}
                          onClick={async () => {
                            if (confirm('팀의 가장 최근 변경을 되돌릴까요?')) {
                              if (await commit(board, '', { undo: true })) setModal(null);
                            }
                          }}
                        >
                          <Undo2 size={14} />
                          되돌리기
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="simple-empty">
                  <History size={28} />
                  <p>아직 변경 내역이 없어요.</p>
                </div>
              )}
              <div className="form-tip">
                <CircleHelp size={16} />
                <span>
                  변경 내역은 최대 50개까지 저장되며, 최근 30개가 표시됩니다. 되돌리기는 팀 전체 일정에 적용됩니다.
                </span>
              </div>
            </div>
          </Dialog>
        )}
        {modal?.type === 'help' && <PlannerHelp demo={demo} onClose={common.onClose} />}
        {!readOnly && recovery && recoveryOpen && (
          <RecoveryDialog
            key={recovery.id}
            draft={recovery}
            stored={recoveryStored}
            shared={Boolean(shareToken)}
            updateDraft={keepRecovery}
            current={state}
            saving={saving}
            commit={commit}
            discard={() => {
              if (!savingRef.current) {
                keepRecovery(null);
                setRecoveryOpen(false);
              }
            }}
            onClose={() => {
              if (!savingRef.current) setRecoveryOpen(false);
            }}
          />
        )}
        {toast && (!timelineBusy || toast.error) && (
          <div
            className={`toast ${toast.error ? 'toast-error' : ''} ${modal?.type === 'personSchedule' ? 'toast-adjustment' : ''}`}
            role={toast.error ? 'alert' : 'status'}
          >
            {toast.error ? <Activity size={18} /> : <Check size={18} />}
            <span>{toast.text}</span>
            {!projectBusy && toast.undoRevision === state.revision && quickUndo.available && !modal && !recovery && (
              <button className="toast-undo" onClick={() => void undoLatest()} disabled={saving || timelineBusy}>
                되돌리기
              </button>
            )}
            <button onClick={() => setToast(null)} aria-label="알림 닫기">
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </InlineEditingContext.Provider>
  );
}
