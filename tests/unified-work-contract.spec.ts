import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import legacy from './fixtures/unified-work-legacy.json' with { type: 'json' };
import { validateLocalBoard } from '../src/validateLocalBoard';
import { calculateSchedule } from '../src/scheduling';
import type { Board } from '../src/types';

const cases: {
  valid: { name: string; data: Board }[];
  invalid: { name: string; data: unknown; message: string }[];
} = JSON.parse(execFileSync('.venv/bin/python', ['tests/unified_work_fixture.py'], { encoding: 'utf8' }));

function python(boards: unknown[]) {
  return JSON.parse(
    execFileSync(
      '.venv/bin/python',
      [
        '-c',
        `
import json,sys
from server.scheduler import validate,schedule,ValidationError
results=[]
for data in json.load(sys.stdin):
    try:
        validate(data)
        results.append({'data':data,'schedule':schedule(data)})
    except ValidationError as error:
        results.append({'error':str(error)})
print(json.dumps(results))
`,
      ],
      { input: JSON.stringify(boards), encoding: 'utf8' },
    ),
  );
}

// Canonical JSON bytes ignore object key order introduced by PostgreSQL JSONB.
const bytes = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );

test('기존 보드와 JSON 백업은 확장 전 일정 바이트와 선택 필드 부재를 보존한다', { tag: '@scenario-C332' }, () => {
  const server = python(legacy.fixtures.map(f => f.board));
  legacy.fixtures.forEach((fixture, i) => {
    const board = JSON.parse(JSON.stringify(fixture.board));
    const before = bytes(board);
    validateLocalBoard(board);
    expect(bytes(board), fixture.id).toBe(before);
    expect(bytes(server[i].data), fixture.id).toBe(before);
    expect(bytes(calculateSchedule(board)), fixture.id).toBe(bytes(fixture.schedule));
    expect(bytes(server[i].schedule), fixture.id).toBe(bytes(fixture.schedule));
  });
});

test('새 계약의 계층과 WBS 정의·환산 기준은 배정 일정과 원본을 바꾸지 않는다', { tag: '@scenario-C333' }, () => {
  const inputs = cases.valid.filter(c => c.name !== 'milestone-contract');
  const server = python(inputs.map(c => c.data));
  inputs.forEach(({ name, data }, i) => {
    const before = bytes(data);
    validateLocalBoard(data);
    const flat = structuredClone(data);
    delete flat.hoursPerMonth;
    flat.tasks.forEach(t => {
      delete t.parentId;
      delete t.owner;
      delete t.deliverable;
      delete t.acceptance;
    });
    validateLocalBoard(flat);
    const expected = calculateSchedule(flat);
    expect(bytes(calculateSchedule(data)), name).toBe(bytes(expected));
    expect(bytes(server[i].schedule), name).toBe(bytes(expected));
    expect(bytes(data), name).toBe(before);
    expect(bytes(server[i].data), name).toBe(before);
    expect(expected.summary).toBeUndefined();
    expect(expected.phase).toBeUndefined();
  });
});

test('R5 위반은 서버와 브라우저에서 같은 문구로 거절하고 입력을 보존한다', { tag: '@scenario-C334' }, () => {
  const inputs = cases.invalid.filter(c => !/^(invalid-hours|owner-|deliverable-|acceptance-|milestone-)/.test(c.name));
  const server = python(inputs.map(c => c.data));
  inputs.forEach(({ name, data, message }, i) => {
    const before = bytes(data);
    expect(() => validateLocalBoard(data), name).toThrow(message);
    expect(server[i], name).toEqual({ error: message });
    expect(bytes(data), name).toBe(before);
  });
});

test('새 선택 필드는 정수·문자열 한도를 넘거나 잘못된 타입이면 거절한다', { tag: '@scenario-C335' }, () => {
  const inputs = cases.invalid.filter(c => /^(invalid-hours|owner-|deliverable-|acceptance-)/.test(c.name));
  const server = python(inputs.map(c => c.data));
  inputs.forEach(({ name, data, message }, i) => {
    expect(() => validateLocalBoard(data), name).toThrow(message);
    expect(server[i], name).toEqual({ error: message });
  });
});

test('마일스톤 계약은 날짜 하나·0일·미배정으로만 받고 기존 일정에 참여하지 않는다', { tag: '@scenario-C336' }, () => {
  const data = cases.valid.find(c => c.name === 'milestone-contract')!.data;
  validateLocalBoard(data);
  const flat = structuredClone(data);
  flat.tasks = flat.tasks.filter(t => t.id !== 'marker');
  const expected = calculateSchedule(flat);
  expect(calculateSchedule(data)).toEqual(expected);
  expect(python([data])[0]).toEqual({ data, schedule: expected });
  const invalid = cases.invalid.filter(c => c.name.startsWith('milestone-'));
  const server = python(invalid.map(c => c.data));
  invalid.forEach(({ name, data, message }, i) => {
    expect(() => validateLocalBoard(data), name).toThrow(message);
    expect(server[i], name).toEqual({ error: message });
  });
});
