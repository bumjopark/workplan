import type { BoardState } from './types';
import type { AdjustmentDraft } from './usePersonAdjustment';

export type TutorialStepId =
  | 'welcome'
  | 'task-order'
  | 'category-order'
  | 'bar-move'
  | 'open-adjust'
  | 'shift-people'
  | 'shift-dates'
  | 'open-leave'
  | 'leave-dates'
  | 'progress'
  | 'finish'
  | 'overview'
  | 'first-move'
  | 'workload'
  | 'wbs-table'
  | 'workload-monthly'
  | 'workload-tasks'
  | 'complete';
export type ProjectTab = 'schedule' | 'workload' | 'wbs';
export type TutorialSignal = 'workload-monthly' | 'workload-tasks';
export type Step = {
  tab?: ProjectTab;
  signal?: TutorialSignal;
  id: TutorialStepId;
  title: string;
  action: string;
  result: string;
  focus?: string;
  mode?: 'reserve' | 'shift' | 'leave';
  done?: (before: BoardState, now: BoardState) => boolean;
  ready?: (draft: AdjustmentDraft | null) => boolean;
};
const scheduleSteps: Step[] = [
  {
    id: 'welcome',
    title: '일정이 바뀌는 순간을 함께 체험해요',
    action:
      '업무 순서부터 일정 미루기, 휴가와 진행률까지 직접 바꿔볼게요. 테두리와 말풍선이 가리키는 곳을 조작하고, 주변 일정의 변화도 함께 확인하세요.',
    result:
      '위쪽 ← →로 언제든 앞뒤로 이동할 수 있어요. 적용한 변경은 유지되고, 확정 전 선택은 조작 화면을 나가면 취소돼요.',
  },
  {
    id: 'task-order',
    title: '업무의 순서를 바꿔보세요',
    action: '기획 안의 업무명 왼쪽 점 손잡이를 잡고, 다른 업무의 위나 아래에 놓으세요. 초록색 선이 놓일 위치예요.',
    result:
      '날짜는 그대로예요. 만들기의 서비스 구현은 하위 업무를 묶은 요약 행으로, 화살표로 접고 펼칠 수 있어요. 손잡이를 오른쪽으로 옮기면 하위에 넣고 왼쪽으로 옮기면 뺍니다. 키보드는 Space → ↑↓←→ → Enter예요.',
    focus: '.task-group[data-category-id="plan"]',
    done: (a, b) => a.data.tasks.map(t => t.id).join() !== b.data.tasks.map(t => t.id).join(),
  },
  {
    id: 'category-order',
    title: '카테고리도 통째로 옮겨요',
    action:
      '기획 제목 왼쪽 점 손잡이를 잡고 만들기 제목 아래쪽에 놓으세요. 다시 해볼 때는 다른 카테고리의 위나 아래로 옮겨보세요.',
    result: '제목뿐 아니라 안의 업무와 일정 막대가 모두 함께 움직여요. 일정표 전체에서 변화를 확인하세요.',
    focus: '.task-group',
    done: (a, b) => a.data.categories.map(c => c.id).join() !== b.data.categories.map(c => c.id).join(),
  },
  {
    id: 'bar-move',
    title: '막대를 끌어 일정을 옮겨보세요',
    action:
      '방향 정리의 디자인 막대를 잡고 오른쪽의 밝은 업무일 칸에 놓으세요. 회색 휴일 칸은 건너뛰세요. 위쪽 날짜 눈금과 아래의 다른 업무를 함께 보세요.',
    result:
      '잡은 담당자의 일정이 이동해요. 겹치는 배정과 비워진 자리가 어떻게 조정되는지 함께 확인하세요. 놓으면 반영되고, 되돌리기도 가능해요.',
    focus: '.task-row[data-task-id="demo-0"]',
    done: (a, b) => JSON.stringify(a.schedule) !== JSON.stringify(b.schedule),
  },
  {
    id: 'open-adjust',
    title: '여러 업무를 한꺼번에 미루려면',
    action: '상단의 일정 조정 버튼을 눌러보세요. 갑자기 다른 일이 생겨 여러 업무를 함께 미뤄야 할 때 쓰는 기능이에요.',
    result: '담당자와 조정 방식을 고르는 설정이 열립니다. 확인한 뒤 →를 눌러 다음으로 가세요.',
    ready: d => Boolean(d),
  },
  {
    id: 'shift-people',
    title: '미룰 사람과 방식을 고르세요',
    action: '미룰 담당자를 체크하고 전체 미루기를 누르세요. 디자인과 프론트엔드처럼 여러 사람을 함께 선택할 수 있어요.',
    result: '체크된 사람의 업무에만 적용돼요. 사람 선택을 마쳤으면 →로 날짜 선택을 체험하세요.',
    mode: 'reserve',
    ready: d => d?.mode === 'shift' && d.personIds.length > 0,
  },
  {
    id: 'shift-dates',
    title: '얼마나 미룰지 정하고 확정하세요',
    action: '날짜 눈금에서 기준 날짜를 누르고 오른쪽 목표 날짜까지 끌어 놓으세요. 두 날짜를 차례로 클릭해도 돼요.',
    result:
      '선택한 담당자와 바뀐 막대를 함께 살펴보세요. 아래 미리보기를 확인하고 확정을 누르세요. 다시 선택으로 재시도할 수 있어요.',
    mode: 'shift',
    focus: '.date-header',
    done: (a, b) => b.revision > a.revision && Boolean(b.history[0]?.description.startsWith('전체 일정 미루기')),
  },
  {
    id: 'open-leave',
    title: '쉬는 날도 일정에 담아요',
    action: '상단의 휴가 등록 버튼을 눌러보세요. 이번에는 담당자의 쉬는 날을 일정에 넣어볼게요.',
    result: '휴가 담당자와 이름, 일정 자동 조정 옵션을 고를 수 있어요. →를 눌러 직접 등록해보세요.',
    ready: d => d?.mode === 'leave',
  },
  {
    id: 'leave-dates',
    title: '휴가를 선택하고 확정하세요',
    action:
      '담당자를 고른 뒤 날짜 눈금에서 휴가 시작일부터 종료일까지 끌어보세요. 일정 자동 조정을 켜면 업무가 휴가일을 피해 배치돼요.',
    result:
      '아래 미리보기의 확정을 누르면 휴가 표시와 일정에 반영됩니다. 이미 등록한 휴가를 바꾸려면 기존 휴가 선택을 이용하세요.',
    mode: 'leave',
    focus: '.date-header',
    done: (a, b) => JSON.stringify(a.data.leaves) !== JSON.stringify(b.data.leaves),
  },
  {
    id: 'progress',
    title: '진행률도 바로 고쳐보세요',
    action: '사용자 흐름 설계 행의 진행률 숫자를 누르세요. 열린 창에서 다른 값을 고른 뒤 진행률 저장을 누르세요.',
    result: '업무의 진행률 숫자와 표시가 함께 바뀝니다. 이전 단계로 돌아가도 지금까지 적용한 변경은 유지돼요.',
    focus: '.task-row[data-task-id="demo-1"]',
    done: (a, b) =>
      a.data.tasks.find(t => t.id === 'demo-1')?.progress !== b.data.tasks.find(t => t.id === 'demo-1')?.progress,
  },
  {
    id: 'finish',
    title: '이제 자유롭게 써보세요',
    action: '업무 추가, 담당자 관리, 검색과 되돌리기도 써보세요. ←로 돌아가 익숙하지 않은 기능을 다시 체험해도 좋아요.',
    result:
      '지금까지의 체험 내용은 이 페이지에만 남아요. 새로고침하면 처음 예시로 돌아갑니다. 실제 계획을 저장하려면 내 공간을 만들어보세요.',
  },
];

const overviewSteps: Step[] = [
  {
    id: 'overview',
    title: '하나의 프로젝트, 세 가지 관점',
    action:
      '일정은 날짜와 배정, WBS는 업무 정의, 인력·공수는 투입 시간과 월별 M/M이에요. 같은 업무를 세 화면에서 직접 다뤄볼게요.',
    result: '가입 없이 체험해요. 적용한 변경은 이 탭에만 남고, 다시 방문하면 초기화돼요.',
  },
  {
    ...scheduleSteps.find(step => step.id === 'bar-move')!,
    id: 'first-move',
    tab: 'schedule',
    title: '먼저, 일정 하나를 옮겨볼까요?',
    action:
      '‘사용자 흐름 설계’의 디자인 막대를 잡고 오른쪽의 밝은 업무일 칸에 놓아보세요. 회색 휴일 칸에는 놓을 수 없으니 건너뛰세요.',
    focus: '.task-row[data-task-id="demo-1"]',
    result: '옮긴 뒤 다른 막대도 살펴보세요. 실제 배정을 바꾸는 화면이에요. 위쪽 화살표로 다음 기능을 만날 수 있어요.',
  },
  {
    id: 'wbs-table',
    tab: 'wbs',
    title: '같은 업무를 WBS 표로 정리해요',
    action:
      '‘사용자 흐름 설계’ 행의 산출물 칸을 눌러 결과물을 적고 Enter를 누르세요. 완료 기준 칸도 같은 방법으로 적어요.',
    result:
      '예: 산출물은 사용자 흐름도, 완료 기준은 팀원 검토 완료. 표는 일정과 같은 업무라서 적은 내용이 바로 일정에 저장돼요.',
    focus: '.wbs-table',
    // Done when one task gains both definitions in this step; the summary already has both.
    done: (a, b) =>
      b.data.tasks.some(task => {
        const before = a.data.tasks.find(old => old.id === task.id);
        return (
          Boolean(task.deliverable?.trim() && task.acceptance?.trim()) &&
          (before?.deliverable !== task.deliverable || before?.acceptance !== task.acceptance)
        );
      }),
  },
  {
    id: 'workload',
    tab: 'workload',
    title: '같은 날짜, 투입하는 비율은 다르게',
    action:
      '담당자의 업무 투입률을 50처럼 다른 값으로 바꾸고 ‘투입량 저장’을 눌러보세요. 아래 표는 좌우로 밀 수 있어요.',
    result: '하루 8시간의 50%는 4시간이에요. 투입량만 달라지고, 일정 날짜는 유지돼요.',
    focus: '.workload-person',
    done: (a, b) => JSON.stringify(a.data.tasks.map(t => t.load)) !== JSON.stringify(b.data.tasks.map(t => t.load)),
  },
  {
    id: 'workload-monthly',
    tab: 'workload',
    title: '같은 배정을 월별 M/M으로 봐요',
    action: '단위에서 ‘월별 M/M’을 고르세요. 첫 배정 월부터 마지막 배정 월까지 한눈에 보여요.',
    result: '1 M/M = 160시간이면 80시간은 0.500 M/M이에요. 환산 기준은 프로젝트 설정에서 바꿀 수 있어요.',
    focus: '.workload-panel .document-source-tools',
    signal: 'workload-monthly',
  },
  {
    id: 'workload-tasks',
    tab: 'workload',
    title: '업무별 합계도 같은 배정에서 나와요',
    action: '보기에서 ‘업무별’을 고르세요. 요약 업무를 접거나 펼쳐 하위 업무의 합계를 살펴보세요.',
    result: '기간과 단위를 고른 뒤 ‘인력·공수 엑셀 다운로드’를 누르면 사람별·업무별 두 시트를 받을 수 있어요.',
    focus: '.workload-panel .document-source-tools',
    signal: 'workload-tasks',
  },
  {
    id: 'complete',
    title: '이제, 내 방식으로 써보세요',
    action: '일정·WBS·인력·공수는 같은 업무와 배정을 보여 줘요. 한쪽에서 바꾼 내용이 다른 화면에도 바로 반영돼요.',
    result:
      '실제 내 공간에서는 일정 링크와 기준선을 공유할 수 있어요. 체험 내용은 이 탭에서만 유지돼요. 실제 작업은 내 공간에서 시작하세요.',
  },
];
export function tutorialTab(id: TutorialStepId | 'effort' | 'effort-create' | 'effort-edit'): ProjectTab | undefined {
  if (id === 'effort' || id === 'effort-create' || id === 'effort-edit') return 'workload';
  return (
    overviewSteps.find(step => step.id === id)?.tab ??
    (scheduleSteps.some(step => step.id === id) ? 'schedule' : undefined)
  );
}

// Opening and closing cards explain the course and point at nothing.
export const introSteps: TutorialStepId[] = ['overview', 'welcome', 'complete', 'finish'];
// Steps that move a bar open the timeline where that demo bar starts.
export const tutorialDate = (id: TutorialStepId, state: BoardState) =>
  id === 'first-move'
    ? (state.schedule['demo-1']?.start ?? state.data.startDate)
    : id === 'bar-move'
      ? (state.schedule['demo-0']?.personDates?.design?.[0] ?? state.data.startDate)
      : state.data.startDate;

export type TutorialCourse = 'overview' | 'schedule' | 'workload' | 'wbs';
export const tutorialCourses: Record<TutorialCourse, { label: string; description: string; steps: Step[] }> = {
  overview: {
    label: '전체 흐름',
    description: '일정 → WBS → 인력·공수. 같은 업무를 세 가지 관점에서 알아봐요.',
    steps: overviewSteps,
  },
  schedule: {
    label: '일정 조작',
    description: '업무 순서, 막대 이동, 여러 일정 미루기와 휴가를 자세히 연습해요.',
    steps: scheduleSteps,
  },
  workload: {
    label: '인력·공수',
    description: '투입률을 바꾸고 일별 시간·월별 M/M·업무별 합계를 확인해요.',
    steps: overviewSteps.filter(s => s.tab === 'workload'),
  },
  wbs: {
    label: 'WBS 작성',
    description: 'WBS 표에서 업무마다 산출물과 완료 기준을 적어요.',
    steps: overviewSteps.filter(s => s.id === 'wbs-table'),
  },
};
export const tutorialAnchors: Partial<Record<TutorialStepId, string>> = {
  'task-order': '[aria-label="방향 정리 업무 순서 이동"]',
  'category-order': '[aria-label="기획 카테고리 순서 이동"]',
  'bar-move': '.task-row[data-task-id="demo-0"] .task-bar[data-people="design"]',
  'first-move': '.task-row[data-task-id="demo-1"] .task-bar',
  'open-adjust': '[aria-label="담당자 일정 조정"]',
  'open-leave': '[aria-label="휴가 등록"]',
  progress: '.task-row[data-task-id="demo-1"] .task-progress',
  'wbs-table': '[aria-label="사용자 흐름 설계 산출물"]',
};
