import { tutorialAnchors, type Step } from './tutorialSteps';
import type { GuideRect } from './tutorialPlacement';

export type TutorialFocus = { elements: HTMLElement[]; gesture?: 'right' | 'down'; message?: string };
type Context = { complete: boolean; offTrack: boolean; pendingChanges: boolean };

function displayed(element: HTMLElement): boolean {
  if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (
      parent instanceof HTMLDetailsElement &&
      !parent.open &&
      !parent.querySelector(':scope > summary')?.contains(element)
    )
      return false;
  }
  const r = element.getBoundingClientRect();
  return getComputedStyle(element).visibility !== 'hidden' && r.width > 0 && r.height > 0;
}

// Clip to real scroll containers, including the sticky name column and chart headers.
// A hidden or scrolled-out control must never leave a highlight over another control.
export function visibleTutorialRect(element: HTMLElement): GuideRect | null {
  if (!displayed(element)) return null;
  const rect = element.getBoundingClientRect();
  let left = Math.max(5, rect.left),
    top = Math.max(5, rect.top);
  let right = Math.min(innerWidth - 5, rect.right),
    bottom = Math.min(innerHeight - 5, rect.bottom);
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const css = getComputedStyle(parent),
      r = parent.getBoundingClientRect();
    if (/(auto|scroll|hidden|clip)/.test(css.overflowX)) {
      left = Math.max(left, r.left);
      right = Math.min(right, r.right);
    }
    if (/(auto|scroll|hidden|clip)/.test(css.overflowY)) {
      top = Math.max(top, r.top);
      bottom = Math.min(bottom, r.bottom);
    }
  }
  if (element.closest('.task-group'))
    top = Math.max(top, document.querySelector('.vacation-row')?.getBoundingClientRect().bottom ?? 0);
  if (element.closest('.date-header, .task-track'))
    left = Math.max(left, document.querySelector('.task-header')?.getBoundingClientRect().right ?? 0);
  const heading = element.closest('[role="dialog"]')?.querySelector('.dialog-heading');
  if (heading && element.closest('.form-body')) top = Math.max(top, heading.getBoundingClientRect().bottom + 6);
  return right - left >= 4 && bottom - top >= 4 ? { left, top, width: right - left, height: bottom - top } : null;
}

export function resolveTutorialFocus(step: Step, context: Context): TutorialFocus {
  const first = (...selectors: string[]) =>
    selectors.flatMap(selector => [...document.querySelectorAll<HTMLElement>(selector)]).find(displayed);
  const focus = (
    selectors: string[],
    extras: (string | string[])[] = [],
    options: Omit<TutorialFocus, 'elements'> = {},
  ): TutorialFocus => {
    const main = first(...selectors);
    const elements = [
      main,
      ...extras.map(selector => first(...(typeof selector === 'string' ? [selector] : selector))),
    ].filter((el): el is HTMLElement => Boolean(el));
    return { elements: [...new Set(elements)], ...options };
  };
  if (context.offTrack)
    return { elements: [], message: '다른 화면을 살펴보고 있네요. 아래 버튼으로 이 단계의 화면에 돌아갈 수 있어요.' };
  const dialog = first('[role="dialog"]');
  if (dialog) {
    if (step.id === 'progress' && dialog.querySelector('.progress-form')) {
      return focus(['.progress-form .primary'], ['.progress-input-wrap input', '.progress-presets'], {
        message: '진행률을 입력하거나 빠른 선택 값을 누른 뒤, 진행률 저장을 누르세요.',
      });
    }
    return { elements: [dialog], message: '열린 창에서 값을 확인해 적용하거나 닫으면, 원래 단계의 안내가 이어져요.' };
  }
  if (context.complete)
    return {
      elements: [],
      message: '잘 반영됐어요. 바뀐 결과를 살펴보고 다음으로 이동하세요. 같은 조작을 더 해봐도 좋아요.',
    };
  if (step.id === 'overview' || step.id === 'complete') return focus(['.project-tabs']);
  if (step.id === 'welcome' || step.id === 'finish') return { elements: [] };
  if (step.id === 'workload') {
    const inputs = ['[aria-label="방향 정리 디자인 투입률"]', '.workload-person tbody input[type="number"]'];
    return context.pendingChanges
      ? focus(['.workload-person .document-source-tools .primary'], [inputs], {
          message: '입력한 투입률을 확인하고 투입량 저장을 누르세요. 저장 전까지는 미리보기예요.',
        })
      : focus(inputs);
  }
  if (step.id === 'wbs-table')
    return focus(
      ['[aria-label="사용자 흐름 설계 산출물"]', '.wbs-table'],
      ['[aria-label="사용자 흐름 설계 완료 기준"]'],
    );
  if (step.id === 'workload-monthly') {
    return focus(['[aria-label="인력·공수 단위"]'], [], {
      message: '월별 M/M을 골라 같은 배정을 월 단위로 확인하세요.',
    });
  }
  if (step.id === 'workload-tasks') {
    return focus(['[aria-label="인력·공수 보기"]'], [], {
      message: '업무별을 골라 요약 업무와 하위 합계를 확인하세요.',
    });
  }
  if (step.id === 'shift-people')
    return focus(['.person-adjust-toolbar .task-create-mode button:last-child'], ['.adjustment-people']);
  if (step.id === 'shift-dates' || step.id === 'leave-dates') {
    const phase = document.querySelector('.person-adjust-toolbar')?.getAttribute('data-phase');
    if (phase === 'review')
      return focus(['.person-adjust-guide .primary'], [], {
        message: '날짜를 골랐어요. 미리보기를 확인하고 확정을 누르세요. 다시 선택으로 날짜를 고칠 수 있어요.',
      });
    return focus(['.days'], step.id === 'leave-dates' ? ['[aria-label="타임라인 조정 담당자"]'] : [], {
      gesture: phase === 'idle' ? 'right' : undefined,
    });
  }
  const selector = tutorialAnchors[step.id];
  if (selector && !document.querySelector(selector)) {
    return {
      elements: [],
      message:
        '이 단계의 예시 항목이 현재 화면에 없어요. 다음 단계로 이동하거나, 안내를 닫고 ‘처음부터 체험하기’로 예시를 복원할 수 있어요.',
    };
  }
  return focus(selector ? [selector] : [], [], {
    gesture: ['task-order', 'category-order'].includes(step.id)
      ? 'down'
      : ['first-move', 'bar-move'].includes(step.id)
        ? 'right'
        : undefined,
  });
}
