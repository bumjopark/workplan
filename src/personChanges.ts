import { limits } from './boardContract';
import { calculateSchedule } from './scheduling';
import { withLeaves } from './calendar';
import { withReservedTimes, shiftPeopleSchedule } from './personSchedule';
import { rangeWorkDates } from './rangeAssignment';
import { addDays, personTaskDates, type Board } from './types';

export type PersonChange = {
  mode: 'reserve' | 'shift' | 'leave';
  personId: string;
  personIds?: string[];
  start: string;
  end: string;
  id: string;
  editingId?: string;
  deleting?: boolean;
  label: string;
  shiftDays?: number;
  from?: string;
  reschedule?: boolean;
};
export function applyPersonChange(
  board: Board,
  change: PersonChange,
): { board: Board; days: number; daysByPerson?: Record<string, number> } {
  const { mode, personId, start, end, editingId, deleting, label } = change;
  const people = mode === 'leave' ? [personId] : (change.personIds ?? [personId]);
  if (
    !people.length ||
    new Set(people).size !== people.length ||
    people.some(id => !board.people.some(p => p.id === id))
  )
    throw new Error('담당자를 선택해 주세요.');
  if (editingId && people.length !== 1) throw new Error('기존 구간은 담당자 한 명씩 수정해 주세요.');
  if (mode === 'shift') {
    if (
      change.shiftDays !== undefined &&
      (!Number.isInteger(change.shiftDays) || change.shiftDays < 1 || change.shiftDays > limits.duration)
    )
      throw new Error(`미룰 기간은 1~${limits.duration} 업무일로 입력해 주세요.`);
    const schedule = calculateSchedule(board),
      daysByPerson: Record<string, number> = {};
    const from = change.shiftDays === undefined ? start : change.from;
    const shifts: { personId: string; days: number }[] = [];
    for (const id of people) {
      if (
        people.length > 1 &&
        !board.tasks.some(t => personTaskDates(t, schedule[t.id], id).some(d => !from || d >= from))
      ) {
        daysByPerson[id] = 0;
        continue;
      }
      try {
        let days = change.shiftDays;
        if (days === undefined) {
          if (end <= start) throw new Error('기준 날짜보다 오른쪽에 있는 목표 날짜를 선택해 주세요.');
          if (!rangeWorkDates(board, end, end, id).length)
            throw new Error('목표 날짜는 이 담당자가 일할 수 있는 날짜로 선택해 주세요.');
          days = rangeWorkDates(board, start, end, id).filter(d => d < end).length;
          if (!days) throw new Error('최소 1업무일 뒤의 날짜를 선택해 주세요.');
        }
        shifts.push({ personId: id, days });
        daysByPerson[id] = days;
      } catch (error) {
        throw new Error(
          `${board.people.find(p => p.id === id)!.name}: ${error instanceof Error ? error.message : '이동할 일정을 확인해 주세요.'}`,
        );
      }
    }
    if (!Object.values(daysByPerson).some(Boolean)) throw new Error('이동할 배정 일정이 없어요.');
    return {
      board: shiftPeopleSchedule(board, shifts, from),
      days: Math.max(...Object.values(daysByPerson)),
      daysByPerson,
    };
  }
  const items = mode === 'reserve' ? (board.reservedTimes ?? []) : board.leaves;
  const previous = items.find(r => r.id === editingId);
  if ((editingId || deleting) && !previous) throw new Error('이 구간은 이미 삭제되었어요. 다시 확인해 주세요.');
  const remaining = items.filter(r => r.id !== editingId);
  // Delete the saved record even if the user has cleared or inverted draft dates.
  if (deleting && previous)
    return {
      board: mode === 'reserve' ? withReservedTimes(board, remaining) : withLeaves(board, remaining),
      days: rangeWorkDates(board, previous.start, previous.end).length,
    };
  const days = rangeWorkDates(board, start, end).length;
  const name = label.trim() || (mode === 'leave' ? '연차' : '여유 시간');
  if (mode === 'reserve') {
    const additions = people.map((id, index) => ({
      id: editingId || (people.length === 1 ? change.id : `${change.id.slice(0, 72)}-${index}`),
      personId: id,
      start,
      end,
      label: name,
    }));
    return { board: withReservedTimes(board, [...remaining, ...additions]), days };
  }
  const reschedule = change.reschedule ?? (previous && 'reschedule' in previous ? previous.reschedule !== false : true);
  const item = {
    id: editingId || change.id,
    personId,
    start,
    end,
    label: name,
    ...(reschedule ? {} : { reschedule: false }),
  };
  if (!days) throw new Error('휴가에 포함할 업무일이 없어요.');
  if (end > addDays(start, limits.calendarSpan))
    throw new Error(`휴가 종료일은 시작일에서 ${limits.calendarSpan}일 이내로 지정해 주세요.`);
  if (item.label.length > 80) throw new Error('휴가 이름은 80자 이내로 입력해 주세요.');
  if (remaining.some(r => r.personId === personId && r.start <= end && start <= r.end))
    throw new Error('이미 등록한 휴가 기간과 겹칩니다. 기존 휴가를 수정해 주세요.');
  if (remaining.length >= limits.leaves)
    throw new Error(`휴가는 최대 ${limits.leaves.toLocaleString('ko-KR')}개까지 등록할 수 있어요.`);
  return { board: withLeaves(board, [...remaining, item]), days };
}
