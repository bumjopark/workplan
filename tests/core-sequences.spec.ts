import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { auditBoard } from './coreAuditFixtures';
import { applyAssignment } from '../src/assignmentChanges';
import { removePerson } from '../src/teamChanges';
import {
  calculateSchedule,
  createMovePlan,
  prepareEdit,
  resizeScope,
  setOverlapMode,
  unassignScope,
} from '../src/scheduling';
import { assignDateRange, rangeWorkDates } from '../src/rangeAssignment';
import { shiftPeopleSchedule, withReservedTimes } from '../src/personSchedule';
import { withLeaves } from '../src/calendar';
import { reorderRows } from '../src/rowOrder';
import { assertMovePreservesOthers, assertOthersUnchanged, assertSchedule } from './scheduleInvariants';
import { validateLocalBoard } from '../src/validateLocalBoard';
import { addDays, hasAssignment, participationFor, personTaskDates, type Board } from '../src/types';

for (const kind of ['fresh', 'partial', 'mixed', 'overlap', 'rated'])
  for (const seed of [17, 82, 301, 914, 2026, 917])
    test(`처음부터 섞어 쓰기 ${kind}/${seed}: 200회 편집의 사람·업무·날짜 보존`, async ({}, info) => {
      test.setTimeout(120000);
      let board = auditBoard(kind),
        r = seed,
        steps = 0;
      const random = (n: number) => {
        r = (Math.imul(r, 1664525) + 1013904223) >>> 0;
        return Math.floor((r / 4294967296) * n);
      };
      const history: Board[] = [],
        trace: unknown[] = [],
        operations: Record<string, number> = {};
      try {
        for (let step = 0; step < 200; step++) {
          const before = board,
            original = JSON.stringify(board),
            scheduled = calculateSchedule(board),
            task = board.tasks[random(board.tasks.length)];
          const action = random(15),
            person = board.people[random(board.people.length)].id;
          const date = addDays('2026-09-01', random(65)),
            end = addDays(date, random(8));
          let next = board,
            affected: string[] | undefined,
            undone = false;
          trace.push({ step, action, task: task?.id, person, date, end });
          const assigned = task && hasAssignment(task),
            owner = assigned ? task.assigneeIds[random(task.assigneeIds.length)] : person;
          if (action === 0 && assigned && rangeWorkDates(board, date, date, owner).length) {
            next = createMovePlan(board, task.id, [owner])(date);
            affected = [owner];
            assertMovePreservesOthers(board, next, task.id, [owner]);
            expect(
              personTaskDates(
                next.tasks.find(t => t.id === task.id)!,
                calculateSchedule(next)[task.id],
                owner,
              )[0],
            ).toBe(date);
          } else if (action === 1 && assigned) {
            const offset = random(2) ? 1 : -1;
            next = resizeScope(board, task.id, [owner], offset);
            affected = [owner];
            expect(
              participationFor(
                next.tasks.find(t => t.id === task.id)!,
                owner,
              ).days,
            ).toBe(Math.max(1, Math.min(260, participationFor(task, owner).days + offset)));
          } else if (action === 2 && assigned) {
            next = unassignScope(board, task.id, [owner]);
            affected = [owner];
          } else if (action === 3 && task && rangeWorkDates(board, date, end, person).length) {
            next = assignDateRange(board, task.id, [person], date, end);
            affected = [person];
            expect(
              personTaskDates(
                next.tasks.find(t => t.id === task.id)!,
                calculateSchedule(next)[task.id],
                person,
              ),
            ).toEqual(rangeWorkDates(before, date, end, person));
          } else if (action === 4 && task && !task.allocations) {
            const people = assigned ? task.assigneeIds : [person],
              duration = 1 + random(8);
            next = applyAssignment(board, {
              taskId: task.id,
              people,
              duration,
              participation: [],
              date: '',
              dateChanged: false,
              position: assigned ? '__keep' : '__end',
            });
            affected = [...new Set([...task.assigneeIds, ...people])];
          } else if (action === 5 && task && board.tasks.length > 3) {
            next = prepareEdit(board, { ...board, tasks: board.tasks.filter(t => t.id !== task.id) });
            affected = task.assigneeIds;
          } else if (action === 6 && board.tasks.length < 16) {
            const source = board.tasks[0];
            next = prepareEdit(board, {
              ...board,
              tasks: [
                ...board.tasks,
                {
                  ...source,
                  id: `new-${step}`,
                  title: `업무 ${step}`,
                  assigneeIds: [],
                  duration: null,
                  allocations: undefined,
                  participation: undefined,
                  earliestStart: '',
                },
              ],
            });
            affected = [];
          } else if (action === 7 && task) {
            next = prepareEdit(board, {
              ...board,
              tasks: board.tasks.map(t =>
                t.id === task.id ? { ...t, title: `변경 ${step}`, progress: random(101), notes: '메모' } : t,
              ),
            });
            affected = [];
          } else if (action === 8 && task) {
            const same = board.tasks.filter(t => t.categoryId === task.categoryId),
              target = same[random(same.length)];
            next = reorderRows(
              board,
              { kind: 'task', id: task.id, categoryId: task.categoryId, name: task.title },
              target.id,
              Boolean(random(2)),
            );
            affected = [];
          } else if (action === 9) {
            next = prepareEdit(board, {
              ...board,
              holidays: board.holidays.some(h => h.date === date)
                ? board.holidays.filter(h => h.date !== date)
                : [...board.holidays, { date, name: '공휴일' }],
            });
          } else if (action === 10 && rangeWorkDates(board, date, end).length) {
            const collisions = board.leaves.filter(l => l.personId === person && l.start <= end && date <= l.end);
            next = withLeaves(
              board,
              collisions.length
                ? board.leaves.filter(l => !collisions.includes(l))
                : [...board.leaves, { id: `leave-${step}`, personId: person, start: date, end, label: '휴가' }],
            );
            affected = [person];
          } else if (action === 11) {
            const old = board.reservedTimes ?? [],
              collisions = old.filter(l => l.personId === person && l.start <= end && date <= l.end);
            next = withReservedTimes(
              board,
              collisions.length
                ? old.filter(l => !collisions.includes(l))
                : [...old, { id: `reserve-${step}`, personId: person, start: date, end, label: '여유' }],
            );
            affected = [person];
          } else if (action === 12) {
            const people = board.people
              .filter(p => board.tasks.some(t => personTaskDates(t, scheduled[t.id], p.id).length))
              .slice(0, 1 + random(2))
              .map(p => p.id);
            if (!people.length) continue;
            next = shiftPeopleSchedule(
              board,
              people.map(personId => ({ personId, days: 1 + random(3) })),
            );
            affected = people;
          } else if (action === 13 && board.people.length > 1) {
            const replacement = random(2) ? board.people.find(p => p.id !== person)!.id : undefined;
            next = removePerson(board, person, replacement);
            affected = replacement ? [person, replacement] : [person];
            next = {
              ...next,
              people: [...next.people, { id: `person-${step}`, name: '추가 담당자', color: '#43A58F' }],
            };
          } else if (action === 14) {
            next = setOverlapMode(board, !board.allowOverlap);
          } else if (history.length) {
            next = history.pop()!;
            undone = true;
          }
          if (next === board) continue;
          const label = undone ? 'undo' : String(action);
          operations[label] = (operations[label] ?? 0) + 1;
          validateLocalBoard(next);
          assertSchedule(next);
          if (!undone)
            for (const current of next.tasks) {
              const previous = before.tasks.find(t => t.id === current.id);
              for (const id of current.assigneeIds)
                if (previous?.load?.[id] !== undefined && previous.assigneeIds.includes(id))
                  expect(current.load?.[id], '기존 배정의 명시한 투입률 보존').toBe(previous.load[id]);
            }
          if (affected) assertOthersUnchanged(before, next, affected);
          expect(JSON.stringify(before), '수정 함수가 입력 데이터를 직접 바꾸면 취소·복원이 깨짐').toBe(original);
          if (!undone) history.push(board);
          board = next;
          steps++;
          // Changes must serialize without losing plan or per-person dates.
          expect(calculateSchedule(JSON.parse(JSON.stringify(board)))).toEqual(calculateSchedule(board));
        }
        // A change to the fixture or guards must not turn this into a passing loop
        // that silently skips an entire edit path.
        expect(steps, '실제로 검증한 변경 횟수').toBeGreaterThanOrEqual(150);
        for (const action of [...Array.from({ length: 15 }, (_, i) => String(i)), 'undo']) {
          expect(operations[action] ?? 0, `실행되지 않은 편집: ${action}`).toBeGreaterThan(0);
        }
        writeFileSync(info.outputPath('coverage.json'), JSON.stringify({ kind, seed, steps, operations }));
      } catch (error) {
        writeFileSync(info.outputPath('failure.json'), JSON.stringify({ kind, seed, steps, trace, board }, null, 2));
        throw error;
      }
    });
