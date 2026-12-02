import {
  calculateSchedule,
  createMovePlan,
  editIndependentAssignments,
  independentTask,
  reconcilePlan,
  reorderTask,
  unavailableReason,
} from './scheduling';
import { hasAssignment, participationFor, personTaskDates, type Board, type Participation } from './types';

type AssignmentChange = {
  taskId: string;
  people: string[];
  duration: number;
  participation: Participation[];
  date: string;
  dateChanged: boolean;
  position: string;
};

// The legacy form describes participation relative to a shared task. Resolve its
// requested dates, then apply only the changed people to the original schedule.
// Preview, save and conflict recovery use this same transaction.
export function applyAssignment(board: Board, change: AssignmentChange): Board {
  const task = board.tasks.find(t => t.id === change.taskId)!;
  if (task.allocations) throw new Error('이 업무의 배정 방식이 바뀌었어요. 인원별 배정을 다시 확인해 주세요.');
  const { people, duration, participation, date, dateChanged, position } = change;
  const scheduled = calculateSchedule(board)[task.id];
  const updated = {
    ...task,
    participation,
    assigneeIds: people,
    duration,
    earliestStart: dateChanged ? date : task.earliestStart,
  };
  let proposed = reconcilePlan(
    board,
    { ...board, tasks: board.tasks.map(t => (t.id === task.id ? updated : t)) },
    Boolean(dateChanged && date),
  );
  const unplaced = { ...proposed, plan: proposed.plan!.filter(p => p.taskId !== task.id) };
  if (dateChanged && date) {
    const reason = unavailableReason(proposed, updated, date);
    if (reason) throw new Error(reason);
    proposed = createMovePlan(unplaced, task.id)(date);
  } else {
    if (position !== '__keep') proposed = reorderTask(unplaced, task.id, position === '__end' ? undefined : position);
    if (dateChanged)
      proposed = {
        ...proposed,
        plan: proposed.plan!.map(p => (p.taskId === task.id ? { taskId: p.taskId, days: p.days } : p)),
      };
  }
  // A single-person task has no internal coupling to detach.
  if (task.assigneeIds.length <= 1 && people.length === 1 && !participation.length) return proposed;
  const reference = calculateSchedule(proposed)[task.id];
  const base = hasAssignment(task) ? independentTask(board, task.id) : board;
  const reposition: string[] = [];
  const inputs = people.map(personId => {
    const old = participationFor(task, personId),
      next = participationFor(updated, personId);
    const move =
      !task.assigneeIds.includes(personId) || dateChanged || position !== '__keep' || old.startDay !== next.startDay;
    if (move) reposition.push(personId);
    const dates = personTaskDates(move ? updated : task, move ? reference : scheduled, personId);
    return { personId, days: next.days, date: dates[0] };
  });
  return editIndependentAssignments(base, task.id, inputs, reposition);
}
