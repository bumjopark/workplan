import { independentQueue, independentTasks, reconcilePlan } from './scheduling';
import { normalizeParticipation, withoutAssignment, type Board } from './types';

export function removePerson(board: Board, personId: string, replacement?: string): Board {
  if (
    !board.people.some(p => p.id === personId) ||
    (replacement && (replacement === personId || !board.people.some(p => p.id === replacement)))
  )
    throw new Error('업무를 넘길 담당자를 확인해 주세요.');
  // Removing a collaborator must not release the other people's dates from the
  // old shared queue. A replacement's other joint tasks also need isolation.
  let base = independentTasks(board, new Set(board.tasks.filter(t => t.assigneeIds.includes(personId)).map(t => t.id)));
  base = independentQueue(base, replacement ? [personId, replacement] : [personId]);
  const edited = {
    ...base,
    people: base.people.filter(p => p.id !== personId),
    tasks: base.tasks.map(t =>
      !t.assigneeIds.includes(personId)
        ? t
        : t.assigneeIds.length === 1 && !replacement
          ? withoutAssignment(t)
          : normalizeParticipation({
              ...t,
              ...(replacement && t.assigneeIds.length === 1 && t.load?.[personId] !== undefined
                ? { load: { [replacement]: t.load[personId] } }
                : {}),
              allocations: t.allocations?.map(a => ({
                ...a,
                assigneeIds: a.assigneeIds.map(id =>
                  id === personId && t.assigneeIds.length === 1 ? replacement! : id,
                ),
              })),
              assigneeIds: t.assigneeIds.length === 1 ? [replacement!] : t.assigneeIds.filter(id => id !== personId),
            }),
    ),
    leaves: base.leaves.filter(l => l.personId !== personId),
    ...(base.reservedTimes ? { reservedTimes: base.reservedTimes.filter(r => r.personId !== personId) } : {}),
  };
  return reconcilePlan(base, edited);
}
