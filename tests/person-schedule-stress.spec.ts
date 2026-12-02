import { expect, test } from './scheduleFixtures';
import { writeFile } from 'node:fs/promises';
import { withReservedTimes, shiftPeopleSchedule } from '../src/personSchedule';
import { assignDateRange, rangeWorkDates } from '../src/rangeAssignment';
import {
  calculateSchedule,
  createMovePlan,
  independentTasks,
  prepareEdit,
  resizeScope,
  setOverlapMode,
  unassignScope,
} from '../src/scheduling';
import { addDays, hasAssignment, personTaskDates, type Board } from '../src/types';
import { withVacationDay } from '../src/calendar';
import { fixture, write } from './rangeTestHelpers';
import { assertOthersUnchanged, assertSchedule } from './scheduleInvariants';

for (let seed = 1; seed <= 16; seed++)
  test(`담당자 조정 혼합 ${seed}: 비움·일괄 미루기·휴가·드래그 100단계`, async ({ request }, info) => {
    test.setTimeout(120000);
    let b = fixture();
    b.allowOverlap = seed % 2 === 0;
    for (let i = 0; i < 5; i++)
      b.tasks.push({
        ...b.tasks[1],
        id: 'extra-' + i,
        duration: 1 + ((i + seed) % 8),
        assigneeIds: i % 2 ? ['a', 'b'] : ['c'],
      });
    b = independentTasks(b, new Set(b.tasks.filter(hasAssignment).map(t => t.id)));
    let current = await write(request, b);
    const trace: any[] = [];
    let checks = 0,
      changedStates = 0,
      r = seed * 1931;
    const executedOperations: Record<string, number> = {};
    const history: Board[] = [];
    const random = (n: number) => {
      r = (Math.imul(r, 1664525) + 1013904223) >>> 0;
      return r % n;
    };
    try {
      for (let step = 0; step < 100; step++) {
        b = current.data;
        const before = b,
          kind = random(12),
          person = b.people[random(3)].id,
          date = addDays('2026-09-01', random(65)),
          end = addDays(date, random(7)),
          task = b.tasks[random(b.tasks.length)];
        let next = b,
          owners: string[] | undefined;
        trace.push({ step, kind, person, date, end, task: task.id });
        if (kind === 0) {
          const old = b.reservedTimes ?? [],
            collisions = old.filter(x => x.personId === person && x.start <= end && date <= x.end);
          next = withReservedTimes(
            b,
            collisions.length
              ? old.filter(x => !collisions.some(c => c.id === x.id))
              : [...old, { id: `r-${seed}-${step}`, personId: person, start: date, end, label: '비움' }],
          );
          owners = [person];
        } else if (kind === 1 || kind === 2) {
          const from = kind === 2 ? date : undefined;
          if (!b.tasks.some(t => personTaskDates(t, current.schedule[t.id], person).some(d => !from || d >= from)))
            continue;
          next = shiftPeopleSchedule(b, [{ personId: person, days: 1 + random(5) }], from);
          owners = [person];
        } else if (kind === 3 && hasAssignment(task)) {
          const owner = task.assigneeIds[random(task.assigneeIds.length)];
          if (!rangeWorkDates(b, date, date, owner).length) continue;
          next = createMovePlan(b, task.id, [owner])(date);
          owners = [owner];
        } else if (kind === 4 && hasAssignment(task)) {
          const owner = task.assigneeIds[random(task.assigneeIds.length)];
          next = resizeScope(b, task.id, [owner], random(2) ? 1 : -1);
          owners = [owner];
        } else if (kind === 5) {
          if (!rangeWorkDates(b, date, end, person).length) continue;
          next = assignDateRange(b, task.id, [person], date, end);
          owners = [person];
        } else if (kind === 6 && hasAssignment(task)) {
          const owner = task.assigneeIds[random(task.assigneeIds.length)];
          next = unassignScope(b, task.id, [owner]);
          owners = [owner];
        } else if (kind === 7) {
          next = prepareEdit(b, {
            ...b,
            holidays: b.holidays.some(h => h.date === date)
              ? b.holidays.filter(h => h.date !== date)
              : [...b.holidays, { date, name: '회사 휴무' }],
          });
        } else if (kind === 8) {
          const selected = b.people
            .filter(p => b.leaves.some(l => l.personId === p.id && l.start <= date && date <= l.end))
            .map(p => p.id);
          next = prepareEdit(
            b,
            withVacationDay(
              b,
              date,
              selected.includes(person) ? selected.filter(p => p !== person) : [...selected, person],
            ),
          );
          owners = [person];
        } else if (kind === 9) {
          next = setOverlapMode(b, !b.allowOverlap);
        } else if (kind === 10) {
          next = prepareEdit(b, {
            ...b,
            tasks: b.tasks.map(t => (t.id === task.id ? { ...t, notes: `편집 ${step}` } : t)),
          });
          expect(calculateSchedule(next)).toEqual(current.schedule);
        } else {
          if (!history.length) continue;
          const expected = history.pop()!;
          const response = await request.post('/api/undo?workspace=schedule-test', {
            data: { revision: current.revision },
          });
          expect(response.ok(), await response.text()).toBe(true);
          current = await response.json();
          expect(current.data).toEqual(expected);
          expect(current.schedule).toEqual(calculateSchedule(expected));
          assertSchedule(current.data, current.schedule);
          executedOperations.undo = (executedOperations.undo ?? 0) + 1;
          checks++;
          continue;
        }
        if (JSON.stringify(next) !== JSON.stringify(before)) {
          executedOperations[kind] = (executedOperations[kind] ?? 0) + 1;
          changedStates++;
        }
        if (owners) assertOthersUnchanged(before, next, owners);
        assertSchedule(next);
        const revision = current.revision;
        current = await write(request, next);
        if (current.revision !== revision) {
          history.push(before);
          if (history.length > 50) history.shift();
        }
        assertSchedule(current.data, current.schedule);
        checks++;
      }
      expect(changedStates, '실제 데이터가 달라진 조작 수').toBeGreaterThanOrEqual(50);
      expect(Object.keys(executedOperations).length, '실제로 실행한 조작 종류').toBeGreaterThanOrEqual(9);
      await writeFile(
        info.outputPath('coverage.json'),
        JSON.stringify({ seed, attempts: 100, checkedStates: checks, changedStates, executedOperations }),
      );
    } catch (error) {
      await writeFile(info.outputPath('failure.json'), JSON.stringify({ seed, trace, state: current }, null, 2));
      throw error;
    }
  });
