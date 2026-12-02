import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Check, GraduationCap, Pointer, RotateCcw } from 'lucide-react';
import type { BoardState } from './types';
import type { AdjustmentDraft } from './usePersonAdjustment';
import './tutorial.css';
import {
  introSteps,
  tutorialCourses,
  tutorialDate,
  type TutorialCourse,
  type TutorialStepId,
  type TutorialSignal,
  type ProjectTab,
} from './tutorialSteps';
import { placeGuide, type GuideRect as Rect } from './tutorialPlacement';
import { resolveTutorialFocus, visibleTutorialRect, type TutorialFocus } from './tutorialFocus';
type Props = {
  enabled: boolean;
  state: BoardState;
  adjustment: AdjustmentDraft | null;
  modalOpen: boolean;
  busy: boolean;
  pendingChanges: boolean;
  tab: ProjectTab;
  signals: Partial<Record<TutorialSignal, number>>;
  prepare: (step: TutorialStepId | null) => Promise<boolean>;
  leave: () => Promise<boolean>;
};
const pendingNotice = '입력한 변경을 저장하거나 취소한 뒤 이동해 주세요.';

export function DemoTutorial({
  enabled,
  state,
  adjustment,
  modalOpen,
  busy,
  pendingChanges,
  prepare,
  leave,
  tab,
  signals,
}: Props) {
  const [course, setCourse] = useState<TutorialCourse>('overview');
  const [courseChoice, setCourseChoice] = useState<TutorialCourse>('overview');
  const changingCourse = useRef(false);
  const steps = tutorialCourses[course].steps;
  const [choosing, setChoosing] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const [placement, setPlacement] = useState<Rect | null>(null);
  const beforeDialogCollapse = useRef<boolean | null>(null);
  const [hasDialog, setHasDialog] = useState(false);
  const [anchor, setAnchor] = useState<Rect | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!pendingChanges) setNotice(value => (value === pendingNotice ? '' : value));
  }, [pendingChanges]);
  const signalsBefore = useRef(signals);
  const [index, setIndex] = useState<number | null>(0);
  const [rects, setRects] = useState<(Rect & { primary: boolean })[]>([]);
  const [guidance, setGuidance] = useState<Pick<TutorialFocus, 'message' | 'gesture'>>({});
  const [interacted, setInteracted] = useState(false);
  const [gestureFinished, setGestureFinished] = useState(false);
  const measure = useRef<(() => void) | null>(null);
  const [size, setSize] = useState({ width: innerWidth, height: innerHeight });
  const baseline = useRef(state),
    current = useRef(state);
  current.current = state;
  const step = index === null ? null : steps[index];
  const active = enabled && step !== null;
  const offTrack = Boolean(step?.tab && step.tab !== tab);
  const complete =
    !offTrack &&
    !pendingChanges &&
    Boolean(
      step?.done?.(baseline.current, state) ||
      (modalOpen && step?.ready?.(adjustment)) ||
      (step?.signal && (signals[step.signal] ?? 0) > (signalsBefore.current[step.signal] ?? 0)),
    );
  const focusContext = useRef({ complete, offTrack, pendingChanges });
  useLayoutEffect(() => {
    focusContext.current = { complete, offTrack, pendingChanges };
    measure.current?.();
  }, [complete, offTrack, pendingChanges]);
  useEffect(() => {
    setInteracted(false);
    setGestureFinished(false);
    if (!active) return;
    const stopHint = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest('.tutorial-card, .demo-tutorial-bar')) return;
      setInteracted(true);
    };
    document.addEventListener('pointerdown', stopHint, true);
    document.addEventListener('keydown', stopHint, true);
    document.addEventListener('wheel', stopHint, { passive: true, capture: true });
    return () => {
      document.removeEventListener('pointerdown', stopHint, true);
      document.removeEventListener('keydown', stopHint, true);
      document.removeEventListener('wheel', stopHint, true);
    };
  }, [active, step, course]);
  const prepareStep = async (id: TutorialStepId | null) => {
    try {
      if (!(await prepare(id))) {
        setNotice(pendingNotice);
        return false;
      }
      setNotice('');
      return true;
    } catch (error) {
      setNotice(
        `${error instanceof Error ? error.message : '안내를 준비하지 못했어요.'} 다시 시도하거나 안내를 건너뛸 수 있어요.`,
      );
      return false;
    }
  };
  const navigate = async (next: number | null) => {
    if (busy) return;
    const target = next !== null && next >= 0 && next < steps.length ? next : null;
    if (!(await prepareStep(target === null ? null : steps[target].id))) return;
    baseline.current = current.current;
    signalsBefore.current = signals;
    setIndex(target);
    setCollapsed(false);
  };
  const changeCourse = async (next: TutorialCourse) => {
    if (busy || changingCourse.current) return;
    // Keep the select controlled synchronously; entering a course can still await a cell save.
    setCourseChoice(next);
    changingCourse.current = true;
    try {
      if (!(await prepareStep(tutorialCourses[next].steps[0].id))) {
        setCourseChoice(course);
        return;
      }
      setCourse(next);
      setIndex(0);
      setNotice('');
      setChoosing(false);
      setCollapsed(false);
      baseline.current = current.current;
      signalsBefore.current = signals;
    } finally {
      changingCourse.current = false;
    }
  };
  const advance = () => navigate(index === null || index === steps.length - 1 ? null : index + 1);
  const touch = useRef<{ element: HTMLButtonElement; id: number; x: number; y: number } | null>(null);
  const buttonAction = (action: () => void) => ({
    onClick: action,
    onTouchStart: (e: TouchEvent<HTMLButtonElement>) => {
      const t = e.touches[0];
      touch.current =
        e.touches.length === 1 ? { element: e.currentTarget, id: t.identifier, x: t.clientX, y: t.clientY } : null;
    },
    onTouchMove: (e: TouchEvent<HTMLButtonElement>) => {
      const t = e.touches[0],
        start = touch.current;
      if (!t || !start || Math.hypot(t.clientX - start.x, t.clientY - start.y) > 8) touch.current = null;
    },
    onTouchCancel: () => {
      touch.current = null;
    },
    onTouchEnd: (e: TouchEvent<HTMLButtonElement>) => {
      const start = touch.current;
      touch.current = null;
      const t = e.changedTouches[0];
      if (
        e.currentTarget.disabled ||
        !start ||
        start.element !== e.currentTarget ||
        e.touches.length ||
        t.identifier !== start.id ||
        Math.hypot(t.clientX - start.x, t.clientY - start.y) > 8
      )
        return;
      // Activate from touchend: a rapid tap after dragging may have no compatibility click.
      // Cancel that synthetic click so advancing cannot happen twice.
      e.preventDefault();
      action();
    },
  });
  useLayoutEffect(() => {
    if (!active || !step) return;
    let focused = false,
      revealed = false;
    const update = () => {
      const shell = document.querySelector<HTMLElement>('.planner-shell');
      if (!focused && step.focus && step.tab && step.tab !== 'schedule') {
        const panel = document.querySelector<HTMLElement>('.project-panel-container'),
          target = document.querySelector<HTMLElement>(step.focus);
        if (panel && target) {
          panel.scrollTop += target.getBoundingClientRect().top - panel.getBoundingClientRect().top - 65;
          focused = true;
        }
      }
      setSize(s =>
        s.width === innerWidth && s.height === innerHeight ? s : { width: innerWidth, height: innerHeight },
      );
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
      setHasDialog(Boolean(dialog));
      const focus = resolveTutorialFocus(step, focusContext.current);
      if (!revealed && step.tab && step.tab !== 'schedule' && focus.elements[0] && !focusContext.current.offTrack) {
        // Reveal the actual field, including horizontally scrolled tables, once
        // on entry. Never chase the pointer or scroll away while someone types.
        focus.elements[0].scrollIntoView({ block: 'nearest', inline: 'nearest' });
        revealed = true;
      }
      const next = focus.elements.flatMap((el, i) => {
        const r = visibleTutorialRect(el);
        return r ? [{ ...r, primary: i === 0 }] : [];
      });
      setRects(previous => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
      const hint = { message: focus.message, gesture: focus.gesture };
      setGuidance(old => (old.message === hint.message && old.gesture === hint.gesture ? old : hint));
      const a = next.find(r => r.primary) ?? null;
      setAnchor(old => (JSON.stringify(old) === JSON.stringify(a) ? old : a));
      const top = (document.querySelector('.demo-tutorial-bar')?.getBoundingClientRect().bottom ?? 80) + 12;
      if (shell && shell.style.getPropertyValue('--tutorial-toolbar-bottom') !== `${top}px`)
        shell.style.setProperty('--tutorial-toolbar-bottom', `${top}px`);
      const obstacles = [
        ...document.querySelectorAll<HTMLElement>(
          '.task-bar, .person-adjust-toolbar, .person-adjust-guide, .planner-toolbar, .document-savebar, .document-source-tools, .document-table-tools, .document-actions, [role="dialog"], [role="alert"], input, textarea',
        ),
      ]
        .map(el => el.getBoundingClientRect())
        .filter(b => b.width && b.height && b.bottom > top && b.top < innerHeight)
        .map(b => ({ left: b.left, top: b.top, width: b.width, height: b.height }));
      const intro = introSteps.includes(step.id);
      // Popovers reserve space above the dock. Letting the guide float based on
      // their new position creates a feedback loop: dock -> popover moves up ->
      // guide floats -> popover moves down. Keep the dock until editing closes.
      const floating =
        !dialog?.classList.contains('calendar-popover') &&
        !collapsed &&
        !['task-order', 'category-order', 'bar-move', 'shift-dates', 'leave-dates'].includes(step.id) &&
        innerWidth >= 1000 &&
        innerHeight >= 650;
      const height = Math.max(230, cardRef.current?.offsetHeight ?? 230);
      const position =
        floating && (intro || a)
          ? intro
            ? { left: (innerWidth - 360) / 2, top: Math.max(top, (innerHeight - height) / 2), width: 360, height }
            : placeGuide(
                a!,
                { width: 360, height },
                { left: 12, top, width: innerWidth - 24, height: innerHeight - top - 16 },
                obstacles,
              )
          : null;
      setPlacement(old => (JSON.stringify(old) === JSON.stringify(position) ? old : position));
      const dockHeight = position ? 0 : (cardRef.current?.offsetHeight ?? 0);
      if (shell && shell.style.getPropertyValue('--tutorial-dock-height') !== `${dockHeight}px`)
        shell.style.setProperty('--tutorial-dock-height', `${dockHeight}px`);
    };
    const frame = requestAnimationFrame(() => {
      const timeline = document.querySelector<HTMLElement>('.timeline');
      if (timeline && step.focus && (!step.tab || step.tab === 'schedule')) {
        const target = document.querySelector<HTMLElement>(step.focus);
        if (target && step.focus !== '.date-header') {
          const r = timeline.getBoundingClientRect(),
            t = target.getBoundingClientRect();
          const header = (document.querySelector('.sheet-header')?.getBoundingClientRect().height ?? 60) + 45;
          timeline.scrollTop = Math.max(0, timeline.scrollTop + t.top - r.top - header);
        }
        const date = tutorialDate(step.id, current.current);
        const button = document.querySelector<HTMLElement>(`.days [data-date="${date}"]`);
        if (button)
          timeline.scrollLeft +=
            button.getBoundingClientRect().left -
            (document.querySelector('.task-header')?.getBoundingClientRect().right ?? 0) -
            10;
      }
      update();
    });
    // Coalesce mutations and scrolling into one measurement per animation frame.
    // Ignore mutations in our own overlay: updating its rectangles must not
    // trigger another round of layout measurements.
    let measurement = 0;
    const scheduleUpdate = () => {
      if (!measurement)
        measurement = requestAnimationFrame(() => {
          measurement = 0;
          update();
        });
    };
    measure.current = scheduleUpdate;
    const resize = new ResizeObserver(scheduleUpdate);
    resize.observe(document.documentElement);
    for (const element of document.querySelectorAll('.planner-shell, .tutorial-card, .demo-tutorial-bar'))
      resize.observe(element);
    const mutations = new MutationObserver(records => {
      if (
        records.some(
          record =>
            !(record.target instanceof Element) ||
            !record.target.closest('.demo-tutorial-bar, .tutorial-layer, .tutorial-card'),
        )
      )
        scheduleUpdate();
    });
    mutations.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-phase', 'data-mode', 'style', 'class', 'disabled', 'open'],
    });
    document.addEventListener('focusin', scheduleUpdate);
    window.addEventListener('scroll', scheduleUpdate, true);
    window.addEventListener('resize', scheduleUpdate);
    update();
    return () => {
      measure.current = null;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(measurement);
      resize.disconnect();
      mutations.disconnect();
      document.removeEventListener('focusin', scheduleUpdate);
      window.removeEventListener('scroll', scheduleUpdate, true);
      window.removeEventListener('resize', scheduleUpdate);
      document.querySelector<HTMLElement>('.planner-shell')?.style.removeProperty('--tutorial-dock-height');
      document.querySelector<HTMLElement>('.planner-shell')?.style.removeProperty('--tutorial-toolbar-bottom');
    };
  }, [active, step, tab, collapsed]);
  useLayoutEffect(() => {
    if (hasDialog && size.height < 600 && beforeDialogCollapse.current === null) {
      beforeDialogCollapse.current = collapsed;
      setCollapsed(true);
    } else if ((!hasDialog || size.height >= 600) && beforeDialogCollapse.current !== null) {
      setCollapsed(beforeDialogCollapse.current);
      beforeDialogCollapse.current = null;
    }
  }, [hasDialog, size.height]);
  if (!enabled) return null;
  const needsSetup =
    step?.mode &&
    (!adjustment || (step.mode !== adjustment.mode && !(step.id === 'shift-people' && adjustment.mode === 'shift')));
  const gesture =
    anchor && guidance.gesture && !interacted && !gestureFinished && !complete && !offTrack && !collapsed
      ? {
          x: Math.min(anchor.left + anchor.width / 2, size.width - 80),
          y: Math.min(anchor.top + anchor.height / 2, size.height - 85),
        }
      : null;
  return (
    <>
      <div className="demo-tutorial-bar" data-active={active}>
        <span>
          <GraduationCap size={17} />
          <strong>{active ? `${index! + 1} / ${steps.length}` : '자유롭게 체험 중'}</strong>
        </span>
        {active && (
          <select
            aria-label="체험 코스"
            value={courseChoice}
            disabled={busy}
            onChange={e => changeCourse(e.target.value as TutorialCourse)}
          >
            {Object.entries(tutorialCourses).map(([id, c]) => (
              <option key={id} value={id}>
                {id === 'overview' ? '전체 흐름' : `기능별 · ${c.label}`}
              </option>
            ))}
          </select>
        )}
        {active && (
          <nav className="tutorial-navigation" aria-label="튜토리얼 단계 이동">
            <button
              aria-label="이전 단계"
              title="이전 단계"
              disabled={busy || index === 0}
              {...buttonAction(() => navigate(index! - 1))}
            >
              <ArrowLeft size={17} />
            </button>
            <button
              aria-label={index === steps.length - 1 ? '체험 마치기' : '다음 단계'}
              title={index === steps.length - 1 ? '체험 마치기' : '다음 단계'}
              className={complete ? 'tutorial-next-ready' : ''}
              disabled={busy}
              {...buttonAction(advance)}
            >
              <ArrowRight size={17} />
            </button>
          </nav>
        )}
        {!active && (
          <>
            <button disabled={busy || modalOpen} {...buttonAction(() => changeCourse(tab))}>
              이 기능 안내
            </button>
            <button disabled={busy || modalOpen} {...buttonAction(() => setChoosing(!choosing))}>
              안내 선택
            </button>
          </>
        )}
        {active ? (
          <button disabled={busy} {...buttonAction(() => navigate(null))}>
            튜토리얼 건너뛰기
          </button>
        ) : (
          <button
            disabled={busy || modalOpen}
            {...buttonAction(async () => {
              if (!(await leave())) {
                setNotice(pendingNotice);
                return;
              }
              if (confirm('체험 내용을 초기화하고 튜토리얼을 다시 시작할까요?')) location.reload();
            })}
          >
            <RotateCcw size={14} />
            <span>처음부터 체험하기</span>
          </button>
        )}
      </div>
      {!active && choosing && (
        <section className="tutorial-chooser" aria-label="안내 선택">
          <strong>처음이라면 전체 흐름, 필요한 기능만 다시 배우려면 기능별 안내</strong>
          <p>안내를 다시 열어도 지금 작성한 내용은 유지돼요.</p>
          <div>
            {Object.entries(tutorialCourses).map(([id, c]) => (
              <button key={id} className="button" onClick={() => changeCourse(id as TutorialCourse)}>
                <strong>
                  {c.label} · {c.steps.length}단계
                </strong>
                <span>{c.description}</span>
              </button>
            ))}
          </div>
          {notice && <p role="status">{notice}</p>}
        </section>
      )}
      {active && (
        <section
          ref={cardRef}
          className="tutorial-card"
          data-step={step!.id}
          data-course={course}
          data-placement={placement ? 'floating' : 'docked'}
          data-collapsed={collapsed}
          style={placement ? { left: placement.left, top: placement.top, width: placement.width } : undefined}
          role="region"
          aria-label="체험 튜토리얼"
          aria-live="polite"
        >
          <div className="tutorial-card-heading">
            <small>
              {course === 'overview' ? '처음부터 · 전체 흐름' : `기능별 안내 · ${tutorialCourses[course].label}`}
            </small>
            <button className="text-link" aria-expanded={!collapsed} {...buttonAction(() => setCollapsed(!collapsed))}>
              {collapsed ? '설명 펼치기' : '설명 접기'}
            </button>
          </div>
          <div className="tutorial-copy">
            <h2>{step!.title}</h2>
            {!collapsed && (
              <>
                <p>{guidance.message ?? step!.action}</p>
                <details className="tutorial-result">
                  <summary>알아두면 좋아요</summary>
                  <p>{step!.result}</p>
                </details>
              </>
            )}
          </div>
          <div className="tutorial-feedback">
            {complete && (
              <div className="tutorial-complete">
                <Check size={16} />
                <span>잘 반영됐어요.</span>
              </div>
            )}
            {notice && (
              <span role="status" className="tutorial-notice">
                {notice}
              </span>
            )}
            {offTrack && (
              <button className="button small" {...buttonAction(() => prepareStep(step!.id))}>
                안내 화면으로 돌아가기
              </button>
            )}
            {needsSetup && (
              <button className="button small" disabled={busy} {...buttonAction(() => prepareStep(step!.id))}>
                조작 화면 다시 열기
              </button>
            )}
            {['welcome', 'overview'].includes(step!.id) ? (
              <button className="button primary" disabled={busy} {...buttonAction(advance)}>
                체험 시작
                <ArrowRight size={14} />
              </button>
            ) : (
              <button className={`button ${complete ? 'primary' : 'small'}`} disabled={busy} {...buttonAction(advance)}>
                {index === steps.length - 1 ? '자유롭게 체험하기' : '다음으로'}
                <ArrowRight size={14} />
              </button>
            )}
            {step!.id === 'overview' && !collapsed && (
              <p className="tutorial-course-note">
                전체 흐름을 본 뒤, 상단 ‘이 기능 안내’에서 필요한 기능만 더 연습할 수 있어요.
              </p>
            )}
            {step!.id === 'complete' && (
              <a className="text-link" href="/app">
                내 공간에서 시작하기
                <ArrowRight size={14} />
              </a>
            )}
          </div>
        </section>
      )}
      {active &&
        createPortal(
          <svg
            className="tutorial-layer"
            data-interacted={interacted}
            width={size.width}
            height={size.height}
            aria-hidden="true"
          >
            {placement && anchor && !introSteps.includes(step!.id) && (
              <path className="tutorial-pointer" d={guideLine(placement, anchor)} />
            )}
            {rects.map((r, i) => (
              <g key={`${course}:${step!.id}:${i}`}>
                <rect
                  className="tutorial-halo"
                  x={r.left - 2}
                  y={r.top - 2}
                  width={r.width + 4}
                  height={r.height + 4}
                  rx="6"
                />
                <rect
                  className="tutorial-focus"
                  data-primary={r.primary}
                  x={r.left - 2}
                  y={r.top - 2}
                  width={r.width + 4}
                  height={r.height + 4}
                  rx="6"
                />
              </g>
            ))}
            {gesture && (
              <g transform={`translate(${gesture.x} ${gesture.y})`}>
                <g
                  className="tutorial-gesture"
                  data-direction={guidance.gesture}
                  style={
                    {
                      '--gesture-x': guidance.gesture === 'right' ? '42px' : '0px',
                      '--gesture-y': guidance.gesture === 'down' ? '38px' : '0px',
                    } as CSSProperties
                  }
                  onAnimationEnd={() => setGestureFinished(true)}
                >
                  <circle r="9" className="tutorial-gesture-touch" />
                  <Pointer x={-10} y={-4} width={30} height={30} />
                </g>
              </g>
            )}
          </svg>,
          document.body,
        )}
    </>
  );
}

function guideLine(card: Rect, target: Rect): string {
  const cx = card.left + card.width / 2,
    cy = card.top + card.height / 2;
  const tx = target.left + target.width / 2,
    ty = target.top + target.height / 2;
  const horizontal = card.left >= target.left + target.width || target.left >= card.left + card.width;
  if (horizontal) {
    const y = Math.max(target.top + 6, Math.min(cy, target.top + target.height - 6));
    return `M ${cx > tx ? card.left : card.left + card.width} ${Math.max(card.top + 12, Math.min(y, card.top + card.height - 12))} L ${cx > tx ? target.left + target.width : target.left} ${y}`;
  }
  const x = Math.max(target.left + 6, Math.min(cx, target.left + target.width - 6));
  return `M ${Math.max(card.left + 12, Math.min(x, card.left + card.width - 12))} ${cy > ty ? card.top : card.top + card.height} L ${x} ${cy > ty ? target.top + target.height : target.top}`;
}
