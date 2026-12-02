import { expect, test } from './scheduleFixtures';
import { writeFile } from 'node:fs/promises';
import { appendTaskLines } from '../src/bulkTasks';
import { withVacationDay } from '../src/calendar';
import { assignDateRange, rangeWorkDates } from '../src/rangeAssignment';
import {
  calculateSchedule,
  createMovePlan,
  ensurePlan,
  prepareEdit,
  resizeScope,
  setOverlapMode,
  unassignScope,
} from '../src/scheduling';
import { addDays, hasAssignment, type Board } from '../src/types';
import { assertMovePreservesOthers, assertOthersUnchanged, assertSchedule } from './scheduleInvariants';

function fixture(seed: number): Board {
  const people = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id,
    name: `담당자 ${id}`,
    color: ['#D5A83C', '#AA79D9', '#5B8DEF', '#43A58F'][i],
  }));
  return ensurePlan({
    name: `혼합 검증 ${seed}`,
    startDate: '2026-09-01',
    people,
    categories: [{ id: 'cat', name: '공통' }],
    tasks: Array.from({ length: 10 }, (_, i) => {
      const ids = i < 2 ? [] : i % 3 === 0 ? ['a', 'b'] : i % 3 === 1 ? ['b', 'c'] : [people[i % 4].id];
      const allocations = ids.map((id, j) => ({
        id: `alloc-${i}-${id}`,
        assigneeIds: [id],
        duration: 1 + ((seed + i * 3 + j * 5) % 10),
        earliestStart: '',
      }));
      return {
        id: `task-${i}`,
        title: `업무 ${i}`,
        code: '',
        type: 'BE',
        categoryId: 'cat',
        assigneeIds: ids,
        duration: allocations.length ? Math.max(...allocations.map(a => a.duration)) : null,
        earliestStart: '',
        notes: '',
        ...(allocations.length ? { allocations } : {}),
      };
    }),
    leaves: [],
    holidays: [],
    isExample: false,
    allowOverlap: seed % 3 === 0,
  });
}

for (let seed = 1; seed <= 24; seed++)
  test(`무작위 조합 ${seed}: 100회 편집의 매 저장에서 날짜·중복·일수·서버 일치`, async ({ request }, info) => {
    test.setTimeout(120000);
    let r = seed * 9973;
    const random = (n: number) => {
      r = (Math.imul(r, 1664525) + 1013904223) >>> 0;
      return r % n;
    };
    let data = fixture(seed);
    let current = await request.get('/api/state?workspace=schedule-test').then(r => r.json());
    const trace: any[] = [];
    let savedStates = 0;
    const attemptedOperations: Record<string, number> = {},
      executedOperations: Record<string, number> = {};
    let changedStates = 0;
    const save = async (next: Board, description: string) => {
      assertSchedule(next);
      const response = await request.put('/api/state?workspace=schedule-test', {
        data: { revision: current.revision, data: next, description },
      });
      expect(response.ok(), await response.text()).toBeTruthy();
      current = await response.json();
      assertSchedule(current.data, current.schedule);
      data = current.data;
      savedStates++;
    };
    try {
      await save(data, '혼합 검증 초기화');
      for (let step = 0; step < 100; step++) {
        const kind = random(10),
          before = data,
          target = data.tasks[random(data.tasks.length)],
          person = data.people[random(data.people.length)].id;
        const date = addDays('2026-09-01', random(50)),
          end = addDays(date, random(16));
        let next = data,
          affected: string[] | undefined,
          executed = String(kind);
        attemptedOperations[String(kind)] = (attemptedOperations[String(kind)] ?? 0) + 1;
        trace.push({ step, kind, target: target.id, person, date, end });
        if (kind === 0 && hasAssignment(target)) {
          const owner = target.assigneeIds[random(target.assigneeIds.length)];
          if (!rangeWorkDates(data, date, date, owner).length) continue;
          affected = [owner];
          next = createMovePlan(data, target.id, [owner])(date);
          assertMovePreservesOthers(data, next, target.id, [owner]);
          expect(
            calculateSchedule(next)[target.id].personDates?.[owner]?.[0] ?? calculateSchedule(next)[target.id].start,
          ).toBe(date);
        } else if (kind === 1 && hasAssignment(target)) {
          const owner = target.assigneeIds[random(target.assigneeIds.length)];
          affected = [owner];
          next = resizeScope(data, target.id, [owner], random(2) ? 1 : -1);
        } else if (kind === 2) {
          const people = random(3) === 0 ? [person, data.people.find(p => p.id !== person)!.id] : [person];
          if (people.some(id => !rangeWorkDates(data, date, end, id).length)) continue;
          affected = people;
          next = assignDateRange(data, target.id, people, date, end);
        } else if (kind === 3 && hasAssignment(target)) {
          affected = [target.assigneeIds[random(target.assigneeIds.length)]];
          next = unassignScope(data, target.id, affected);
        } else if (kind === 4) {
          const exists = data.holidays.some(h => h.date === date);
          next = prepareEdit(data, {
            ...data,
            holidays: exists
              ? data.holidays.filter(h => h.date !== date)
              : [...data.holidays, { date, name: '회사 휴무' }],
          });
        } else if (kind === 5) {
          const away = data.leaves.filter(l => l.start <= date && date <= l.end).map(l => l.personId);
          next = prepareEdit(
            data,
            withVacationDay(
              data,
              date,
              away.includes(person) ? away.filter(p => p !== person) : [...new Set([...away, person])],
            ),
          );
          affected = [person];
        } else if (kind === 6) {
          next = setOverlapMode(data, !data.allowOverlap);
        } else if (kind === 7) {
          if (data.tasks.length < 18)
            next = prepareEdit(
              data,
              appendTaskLines(data, `생성 ${seed}-${step}\n새 업무 ${seed}-${step}`, {
                categoryId: 'cat',
                type: 'BE',
                notes: '',
              }),
            );
          else {
            affected = target.assigneeIds;
            next = prepareEdit(data, { ...data, tasks: data.tasks.filter(t => t.id !== target.id) });
          }
        } else if (kind === 8) {
          next = prepareEdit(data, {
            ...data,
            tasks: data.tasks.map(t => (t.id === target.id ? { ...t, notes: `메모 ${step}` } : t)),
          });
          expect(calculateSchedule(next)).toEqual(calculateSchedule(data));
        } else {
          executed = '9';
          // A reversible calendar edit must not accumulate drift or lose a requested gap.
          if (data.holidays.some(h => h.date === date)) continue;
          const baseline = calculateSchedule(data),
            temporary = prepareEdit(data, { ...data, holidays: [...data.holidays, { date, name: '임시 휴무' }] });
          await save(temporary, `휴무 추가 ${step}`);
          next = prepareEdit(data, { ...data, holidays: before.holidays });
          expect(calculateSchedule(next)).toEqual(baseline);
        }
        if (affected) assertOthersUnchanged(before, next, affected);
        if (JSON.stringify(next) !== JSON.stringify(before)) {
          executedOperations[executed] = (executedOperations[executed] ?? 0) + 1;
          changedStates++;
        }
        await save(next, `조합 ${seed} 단계 ${step}`);
        if (step % 19 === 18) {
          const expected = current;
          const changed = prepareEdit(data, {
            ...data,
            tasks: data.tasks.map((t, i) => (i === 0 ? { ...t, title: t.title + ' 수정' } : t)),
          });
          await save(changed, '되돌리기 검증');
          const response = await request.post('/api/undo?workspace=schedule-test', {
            data: { revision: current.revision },
          });
          expect(response.ok()).toBeTruthy();
          current = await response.json();
          data = current.data;
          expect(data).toEqual(expected.data);
          expect(current.schedule).toEqual(expected.schedule);
          assertSchedule(data, current.schedule);
        }
      }
      expect(changedStates, '실제 데이터가 달라진 조작 수').toBeGreaterThanOrEqual(50);
      expect(Object.keys(executedOperations).length, '실제로 실행한 조작 종류').toBeGreaterThanOrEqual(8);
      await writeFile(
        info.outputPath('coverage.json'),
        JSON.stringify({ seed, attempts: 100, savedStates, changedStates, attemptedOperations, executedOperations }),
      );
    } catch (error) {
      await writeFile(info.outputPath('reproduction.json'), JSON.stringify({ seed, trace, data, current }, null, 2));
      throw error;
    }
  });
