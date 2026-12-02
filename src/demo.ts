import { addDays, day, isWeekend, today, type Board, type BoardState } from './types';
import { calculateSchedule } from './scheduling';
import { koreanHolidays } from './koreanHolidays';

// The same fictional template on every visit; dates follow the current week.
// Neither edits nor undo snapshots leave this mounted planner.
export function demoState(): BoardState {
  const date = today();
  const startDate = addDays(date, -((day(date).getDay() + 6) % 7));
  const rows: [string, string, string[], number, number][] = [
    ['방향 정리', 'plan', ['design', 'frontend', 'backend'], 2, 100],
    ['사용자 흐름 설계', 'plan', ['design'], 3, 60],
    ['화면 디자인', 'build', ['design'], 5, 30],
    ['첫 화면 만들기', 'build', ['frontend'], 4, 20],
    ['로그인과 내 공간', 'build', ['frontend', 'backend'], 5, 0],
    ['공유 링크 연결', 'build', ['backend'], 3, 0],
    ['모바일 사용성 점검', 'launch', ['design', 'frontend'], 3, 0],
    ['함께 써 보고 개선하기', 'launch', ['frontend', 'backend'], 4, 0],
    ['출시 준비', 'launch', ['design', 'frontend', 'backend'], 2, 0],
  ];
  const data: Board = {
    name: '새로운 서비스 출시 · 나만의 체험',
    startDate,
    people: [
      { id: 'design', name: '디자인', color: '#D19B62' },
      { id: 'frontend', name: '프론트엔드', color: '#5B8DEF' },
      { id: 'backend', name: '백엔드', color: '#43A58F' },
    ],
    categories: [
      { id: 'plan', name: '기획' },
      { id: 'build', name: '만들기' },
      { id: 'launch', name: '출시' },
    ],
    tasks: [
      ...rows.map(([title, categoryId, assigneeIds, duration, progress], i) => ({
        id: `demo-${i}`,
        title,
        categoryId,
        assigneeIds,
        duration,
        progress,
        earliestStart: startDate,
        notes: '',
        code: '',
        type: '기타',
        // Status is a separate field from progress; the example shows both moving together.
        ...(progress === 100 ? { status: 'done' as const } : progress ? { status: 'doing' as const } : {}),
        ...(categoryId === 'build' ? { parentId: 'demo-build-summary' } : {}),
      })),
      {
        id: 'demo-build-summary',
        title: '서비스 구현',
        type: '기타',
        categoryId: 'build',
        code: 'BUILD',
        notes: '디자인부터 공유 기능까지 묶어 살펴보세요.',
        owner: '프로젝트 리더',
        deliverable: '검증 가능한 서비스 화면',
        acceptance: '핵심 사용 흐름과 공유 기능 검수 완료',
        assigneeIds: [],
        duration: null,
        earliestStart: '',
      },
    ],
    leaves: [],
    holidays: koreanHolidays.map(holiday => ({ ...holiday })),
    isExample: true,
  };
  // The launch report sits on the first workday after the last planned work.
  const planned = calculateSchedule(data);
  let report = addDays(
    Object.values(planned).reduce((last, s) => (s.end > last ? s.end : last), startDate),
    1,
  );
  while (isWeekend(report) || data.holidays.some(h => h.date === report)) report = addDays(report, 1);
  data.tasks.push({
    id: 'demo-launch-report',
    title: '출시 보고',
    type: '기타',
    categoryId: 'launch',
    code: '',
    notes: '출시 결과를 공유하는 날이에요. 마일스톤은 날짜 하나로 표시되고 다른 일정을 밀지 않아요.',
    milestone: true,
    assigneeIds: [],
    duration: 0,
    earliestStart: report,
  });
  return {
    revision: 1,
    data,
    schedule: calculateSchedule(data),
    updatedAt: new Date().toISOString(),
    history: [],
    access: { canEdit: true, canShare: false, isOwner: false, kind: 'demo' },
  };
}
