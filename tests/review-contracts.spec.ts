import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { auditBoard } from './coreAuditFixtures';
import { calculateSchedule, createMovePlan } from '../src/scheduling';
import { recoverDraft, type EditIntent } from '../src/editing';
import { reorderRows } from '../src/rowOrder';
import { validateLocalBoard } from '../src/validateLocalBoard';
import { limits } from '../src/boardContract';
import { applyPersonChange, type PersonChange } from '../src/personChanges';
import { labelPersonPreview } from '../src/personPreview';
import { sameSchedule } from '../src/timelineProjection';
import { demoState } from '../src/demo';
import { koreanHolidays, mergeKoreanHolidays } from '../src/koreanHolidays';
import { personTaskDates } from '../src/types';

test('체험 일정은 2026년 추석과 대체공휴일을 건너뛰며 기존 휴무명은 유지한다', () => {
  const board = demoState().data;
  expect(board.holidays).toEqual(koreanHolidays);
  const fixed = {
    ...board,
    startDate: '2026-09-21',
    tasks: board.tasks.map(task => ({ ...task, earliestStart: '2026-09-21' })),
  };
  expect(calculateSchedule(fixed)['demo-1'].dates).toEqual(['2026-09-23', '2026-09-28', '2026-09-29']);
  expect(fixed.holidays.some(holiday => holiday.date === '2026-09-28')).toBe(false);
  const custom = [{ date: '2026-09-24', name: '회사 창립일' }];
  const merged = mergeKoreanHolidays(custom);
  expect(merged.find(holiday => holiday.date === '2026-09-24')?.name).toBe('회사 창립일');
  expect(mergeKoreanHolidays(merged)).toEqual(merged);
  expect(merged.filter(holiday => holiday.date === '2026-09-24')).toHaveLength(1);
});

test('변경 안내는 배정 데이터 형식이 아닌 실제 담당자별 날짜로 판단한다', () => {
  const shared = { start: '2026-09-14', end: '2026-09-15', dates: ['2026-09-14', '2026-09-15'] };
  const independent = { ...shared, personDates: { a: shared.dates, b: shared.dates } };
  expect(sameSchedule(shared, independent)).toBe(true);
  expect(sameSchedule(independent, shared)).toBe(true);
  expect(
    sameSchedule(
      { ...shared, personDates: { a: ['2026-09-14'], b: ['2026-09-15'] } },
      { ...shared, personDates: { a: ['2026-09-15'], b: ['2026-09-14'] } },
    ),
  ).toBe(false);
  expect(sameSchedule(independent, { ...shared, personDates: { a: shared.dates } })).toBe(false);
  const board = auditBoard('fresh'),
    before = calculateSchedule(board);
  const after = calculateSchedule(createMovePlan(board, 'demo-4', ['backend'])('2026-09-21'));
  expect(board.tasks.filter(t => !sameSchedule(before[t.id], after[t.id])).map(t => t.id)).toEqual(['demo-4']);
});

for (const mode of ['leave', 'reserve'] as const) {
  test(`${mode} 삭제는 수정 중인 날짜·이름을 검증하지 않고 저장된 구간만 제거한다`, () => {
    const base = auditBoard('mixed');
    const change: PersonChange = {
      mode,
      id: 'delete-me',
      personId: 'frontend',
      start: '2026-09-16',
      end: '2026-09-17',
      label: '삭제 대상',
    };
    const saved = applyPersonChange(base, change).board;
    const field = mode === 'leave' ? 'leaves' : 'reservedTimes';
    for (const draft of [
      { start: '', end: '' },
      { start: '2026-09-17', end: '2026-09-16' },
    ]) {
      const result = applyPersonChange(saved, {
        ...change,
        ...draft,
        label: 'x'.repeat(81),
        editingId: change.id,
        deleting: true,
      });
      expect(result.board[field]).toEqual(base[field] ?? []);
      const actual = calculateSchedule(result.board),
        expected = calculateSchedule(base);
      for (const task of base.tasks)
        for (const person of task.assigneeIds) {
          const updated = result.board.tasks.find(item => item.id === task.id)!;
          expect(personTaskDates(updated, actual[task.id], person)).toEqual(
            personTaskDates(task, expected[task.id], person),
          );
        }
      expect(saved[field]?.some(item => item.id === change.id)).toBe(true);
    }
    expect(() => applyPersonChange(base, { ...change, editingId: change.id, deleting: true })).toThrow('이미 삭제');
  });
  test(`${mode} 이름 수정은 미리보기 일정 객체를 재사용하고 실제 저장과 일치한다`, () => {
    const base = auditBoard('mixed');
    const change: PersonChange = {
      mode,
      id: 'new-absence',
      personId: 'frontend',
      start: '2026-09-16',
      end: '2026-09-17',
      label: '',
    };
    const data = applyPersonChange(base, change).board;
    const dates = { board: data, schedule: calculateSchedule(data) };
    for (const label of ['교', '교육', '교육 일정 😀']) {
      const preview = labelPersonPreview(dates, base, { ...change, label });
      expect(preview.schedule).toBe(dates.schedule);
      const saved = applyPersonChange(base, { ...change, label }).board;
      expect(preview.board.tasks).toBe(dates.board.tasks);
      expect(preview.board.plan).toBe(dates.board.plan);
      expect(preview.board[mode === 'leave' ? 'leaves' : 'reservedTimes']).toEqual(
        saved[mode === 'leave' ? 'leaves' : 'reservedTimes'],
      );
      expect(calculateSchedule(saved)).toEqual(preview.schedule);
      expect(calculateSchedule(preview.board)).toEqual(dates.schedule);
    }
  });
}

for (const kind of ['fresh', 'partial', 'mixed', 'overlap']) {
  test(`행 순서 충돌 복구는 최신 일정과 다른 탭 메모를 보존한다: ${kind}`, () => {
    const base = auditBoard(kind);
    const [first, second] = base.tasks.filter(t => t.categoryId === base.tasks[0].categoryId);
    const item = { kind: 'task' as const, id: first.id, categoryId: first.categoryId, name: first.title };
    const intent: EditIntent = { kind: 'row-order', item, target: second.id, after: true };
    const data = reorderRows(base, item, second.id, true);
    const latest = createMovePlan(base, base.tasks[3].id, ['frontend'])('2026-09-24');
    latest.tasks[0].notes = '다른 탭에서 작성한 메모';
    const draft = { id: 'draft', workspace: 'test', base, data, intent, description: '표시 순서 변경' };
    const merged = recoverDraft(draft, latest);
    expect(calculateSchedule(merged)).toEqual(calculateSchedule(latest));
    expect(merged.tasks.find(t => t.id === first.id)?.notes).toBe('다른 탭에서 작성한 메모');
    expect(merged.tasks.filter(t => t.categoryId === first.categoryId).map(t => t.id)).toEqual([second.id, first.id]);
    expect(() => recoverDraft(draft, { ...latest, tasks: latest.tasks.filter(t => t.id !== second.id) })).toThrow(
      '삭제',
    );
  });
}

test('TS/Python 검증 및 일정 출력은 실제 JSON으로 일치한다', () => {
  const boards = ['fresh', 'partial', 'mixed', 'overlap'].map(auditBoard);
  const base = auditBoard('fresh');
  const invalid = [
    { ...base, extra: true },
    { ...base, people: [{ ...base.people[0], extra: true }, ...base.people.slice(1)] },
    {
      ...base,
      holidays: [
        { date: base.startDate, name: '하나' },
        { date: base.startDate, name: '중복' },
      ],
    },
    {
      ...base,
      leaves: [{ id: 'bad', personId: 'missing', start: base.startDate, end: base.startDate, label: '휴가' }],
    },
    { ...base, name: '\ud800' },
    { ...base, tasks: [{ ...base.tasks[0], notes: 'x'.repeat(limits.notes + 1) }, ...base.tasks.slice(1)] },
    { ...base, tasks: [{ ...base.tasks[0], duration: limits.duration + 1 }, ...base.tasks.slice(1)] },
    {
      ...base,
      leaves: [{ id: 'too-long', personId: 'frontend', start: '2026-01-01', end: '2027-01-03', label: '휴가' }],
    },
  ];
  const moved = boards.flatMap(board =>
    ['2026-09-16', '2026-10-12'].map(date => createMovePlan(board, 'demo-4', ['backend'])(date)),
  );
  const valid = [
    ...boards,
    ...moved,
    { ...base, name: '🧩'.repeat(80) },
    {
      ...base,
      tasks: [{ ...base.tasks[0], notes: 'x'.repeat(limits.notes), duration: limits.duration }, ...base.tasks.slice(1)],
    },
  ];
  const inputs = [...valid, ...invalid];
  const file = test.info().outputPath('boards.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(inputs));
  const expected = JSON.parse(
    execFileSync(
      '.venv/bin/python',
      [
        '-c',
        `
import json, sys
from server.scheduler import validate, schedule, ValidationError
results = []
for board in json.load(open(sys.argv[1])):
    try: results.append({'valid': True, 'schedule': schedule(validate(board))})
    except ValidationError: results.append({'valid': False})
json.dump(results, sys.stdout)
`,
        file,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 30000 },
    ),
  );
  inputs.forEach((board, index) => {
    if (index < valid.length) {
      validateLocalBoard(board);
      expect(expected[index]).toEqual({ valid: true, schedule: calculateSchedule(board) });
    } else {
      expect(() => validateLocalBoard(board)).toThrow();
      expect(expected[index]).toEqual({ valid: false });
    }
  });
});

test('긴 연속 휴무를 건너뛰는 계산은 서버와 브라우저가 동일하다', () => {
  const base = auditBoard();
  const data = {
    ...base,
    startDate: '2000-01-01',
    allowOverlap: true,
    holidays: [],
    plan: undefined,
    tasks: Array.from({ length: 1000 }, (_, i) => ({
      ...base.tasks[0],
      id: `long-${i}`,
      duration: 1,
      earliestStart: '2000-01-01',
      assigneeIds: ['frontend'],
    })),
    leaves: Array.from({ length: 100 }, (_, i) => ({
      id: `leave-${i}`,
      personId: 'frontend',
      label: '휴가',
      start: `${2000 + i}-01-01`,
      end: `${2000 + i}-12-31`,
    })),
  };
  const started = performance.now();
  const actual = calculateSchedule(data);
  expect(performance.now() - started).toBeLessThan(3000);
  expect(new Set(Object.values(actual).map(row => row.start))).toEqual(new Set(['2100-01-01']));
  const file = test.info().outputPath('long-closure.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
  const expected = JSON.parse(
    execFileSync(
      '.venv/bin/python',
      [
        '-c',
        'import json,sys; from server.scheduler import validate,schedule; print(json.dumps(schedule(validate(json.load(open(sys.argv[1]))))))',
        file,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 5000 },
    ),
  );
  expect(actual).toEqual(expected);
});

test('달력 계산 한도 경계에서 브라우저와 서버가 같은 저장본을 허용한다', () => {
  const base = auditBoard();
  const data = {
    ...base,
    plan: undefined,
    allowOverlap: true,
    startDate: '2026-10-05',
    leaves: [],
    holidays: [],
    reservedTimes: [],
    tasks: [{ ...base.tasks[0], assigneeIds: ['frontend'], duration: 2, earliestStart: '2026-10-05' }],
  };
  const file = test.info().outputPath('calendar-boundary.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
  const savedLimit = limits.calendarChecks;
  try {
    for (const budget of [3, 4, 5]) {
      limits.calendarChecks = budget;
      const expected = JSON.parse(
        execFileSync(
          '.venv/bin/python',
          [
            '-c',
            `
import json,sys
from server.scheduler import schedule,LIMITS,ValidationError
LIMITS['calendarChecks']=int(sys.argv[2])
try: print(json.dumps({'schedule':schedule(json.load(open(sys.argv[1])))}))
except ValidationError: print(json.dumps({'rejected':True}))
`,
            file,
            String(budget),
          ],
          { encoding: 'utf8', timeout: 5000 },
        ),
      );
      if (budget < 4) {
        expect(expected).toEqual({ rejected: true });
        expect(() => calculateSchedule(data)).toThrow('계산 한도');
      } else expect(calculateSchedule(data)).toEqual(expected.schedule);
    }
  } finally {
    limits.calendarChecks = savedLimit;
  }
});

test('CSV 담당자별 날짜는 셀 한도를 넘으면 계속 열로 보존하고 수식을 차단한다', async () => {
  const { scheduleCSV } = await import('../src/csvExport');
  const base = auditBoard();
  const people = Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, name: `직원${i}`, color: '#123456' }));
  const board = {
    ...base,
    people,
    leaves: [],
    tasks: [{ ...base.tasks[0], title: '=1+1', assigneeIds: people.map(p => p.id), duration: 260 }],
  };
  const dates = Array.from({ length: 260 }, (_, i) => new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10));
  const csv = scheduleCSV(board, {
    [board.tasks[0].id]: {
      start: dates[0],
      end: dates.at(-1)!,
      dates,
      personDates: Object.fromEntries(people.map(p => [p.id, dates])),
    },
  });
  const rows = csv
    .slice(1)
    .split('\r\n')
    .map(line => [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(match => match[1].replaceAll('""', '"')));
  expect(rows).toHaveLength(2);
  expect(rows[0].length).toBeGreaterThan(11);
  expect(rows[1]).toHaveLength(rows[0].length);
  expect(rows[1][4]).toBe("'=1+1");
  expect(rows[1].every(cell => cell.length <= 32767)).toBe(true);
  const detail = [rows[1][6], ...rows[1].slice(12)].join('; ');
  for (const person of people) expect(detail).toContain(`${person.name}: ${dates.join(' / ')}`);
});
