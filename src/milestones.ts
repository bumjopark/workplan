import { isWeekend, type Board, type Task } from './types';

export const milestoneMessages = {
  offDay: '휴무일에 있는 마일스톤이에요. 날짜는 그대로 두었어요.',
  workdayOnly: '마일스톤은 업무일(주말·공통 휴무가 아닌 날)에만 둘 수 있어요.',
  assigned: '담당자나 일정이 배정된 업무는 마일스톤으로 바꿀 수 없어요. 배정을 먼저 해제해 주세요.',
  summary: '하위 업무가 있는 업무는 마일스톤으로 바꿀 수 없어요.',
  date: '마일스톤 날짜를 정해 주세요.',
};

// Checked only when a user picks or drops a date. Saved milestones keep their date
// when a holiday is added later, so the server never rejects that holiday.
export const isWorkday = (board: Pick<Board, 'holidays'>, date: string) =>
  Boolean(date) && !isWeekend(date) && !board.holidays.some(h => h.date === date);

export const milestoneOffDay = (board: Pick<Board, 'holidays'>, task: Task) =>
  Boolean(task.milestone && task.earliestStart && !isWorkday(board, task.earliestStart));

export function toMilestone(task: Task, date: string): Task {
  const next: Task = { ...task, milestone: true, assigneeIds: [], duration: 0, earliestStart: date };
  delete next.allocations;
  delete next.participation;
  delete next.load;
  return next;
}

export function fromMilestone(task: Task): Task {
  const next: Task = { ...task, duration: null, earliestStart: '' };
  delete next.milestone;
  return next;
}

export const setMilestoneDate = (board: Board, id: string, date: string): Board => ({
  ...board,
  tasks: board.tasks.map(task => (task.id === id ? { ...task, earliestStart: date } : task)),
});
