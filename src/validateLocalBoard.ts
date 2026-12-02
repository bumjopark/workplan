import projectContract from '../shared/project_contract.json' with { type: 'json' };
import type { Board } from './types';
import { boardContract as contract, limits } from './boardContract';

// The demo has no server validator. Check untrusted JSON imports before scheduling.
export function validateLocalBoard(input: unknown): asserts input is Board {
  const fail = (message = '올바른 일정 백업 파일을 선택해 주세요.'): never => {
    throw new Error(message);
  };
  const object = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? v : fail());
  const text = (v: unknown, max: number, empty = false) => {
    if (typeof v !== 'string' || Array.from(v).length > max || (!empty && !v.trim())) fail();
  };
  const integer = (v: unknown, min: number, max: number) => {
    if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) fail();
  };
  const date = (v: unknown) => {
    if (
      typeof v !== 'string' ||
      !/^(20\d\d|2100)-\d\d-\d\d$/.test(v) ||
      !Number.isFinite(Date.parse(v)) ||
      new Date(v).toISOString().slice(0, 10) !== v
    )
      fail('날짜는 2000~2100년의 올바른 날짜여야 합니다.');
  };
  const list = (v: unknown, max: number): any[] =>
    Array.isArray(v) && v.length <= max ? v : fail('항목 수 제한을 초과했거나 백업 형식이 잘못됐어요.');
  const ids = (rows: any[]) => {
    const seen = new Set<string>();
    for (const raw of rows) {
      const r = object(raw);
      if (
        typeof r.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,80}$/.test(r.id) ||
        seen.has(r.id) ||
        Object.hasOwn(Object.prototype, r.id)
      )
        fail();
      seen.add(r.id);
    }
    return seen;
  };
  const b = object(input);
  const fields = (value: unknown, kind: keyof typeof contract.fields) => {
    const row = object(value);
    if (Object.keys(row).some(key => !contract.fields[kind].includes(key)))
      fail('일정 데이터에 알 수 없는 필드가 있습니다.');
  };
  const unicode = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const character of value) {
        const code = character.codePointAt(0)!;
        if (code >= 0xd800 && code <= 0xdfff) fail('올바르지 않은 유니코드 문자입니다.');
      }
    } else if (value && typeof value === 'object')
      for (const [key, item] of Object.entries(value)) {
        unicode(key);
        unicode(item);
      }
  };
  unicode(b);
  fields(b, 'board');
  text(b.name, 80);
  date(b.startDate);
  if (typeof b.isExample !== 'boolean' || (b.allowOverlap !== undefined && typeof b.allowOverlap !== 'boolean')) fail();
  if (
    b.hoursPerMonth !== undefined &&
    (!Number.isInteger(b.hoursPerMonth) || b.hoursPerMonth < 1 || b.hoursPerMonth > limits.hoursPerMonth)
  )
    fail(`월 환산 기준 시간은 1~${limits.hoursPerMonth} 사이의 정수여야 합니다.`);
  const people = list(b.people, contract.limits.people),
    categories = list(b.categories, contract.limits.categories),
    tasks = list(b.tasks, contract.limits.tasks),
    leaves = list(b.leaves, contract.limits.leaves),
    holidays = list(b.holidays, contract.limits.holidays),
    reserved = list(b.reservedTimes ?? [], contract.limits.reservedTimes);
  for (const key of ['people', 'categories', 'tasks', 'leaves', 'holidays', 'reservedTimes'] as const)
    for (const row of b[key] ?? []) fields(row, key);
  const personIds = ids(people),
    categoryIds = ids(categories),
    taskIds = ids(tasks);
  ids(leaves);
  ids(reserved);
  for (const p of people) {
    if (p.dailyMinutes !== undefined) integer(p.dailyMinutes, 1, projectContract.maxDailyMinutes);
    text(p.name, 40);
    if (!/^#[0-9a-fA-F]{6}$/.test(p.color)) fail();
  }
  for (const c of categories) text(c.name, 80);
  // Contract only: these references must never change task order or the plan.
  const taskById = new Map(tasks.map(t => [t.id, t]));
  const parents = new Map<string, string>();
  for (const t of tasks) {
    if (t.parentId === undefined || t.parentId === null) continue;
    if (
      typeof t.parentId !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(t.parentId) ||
      Object.hasOwn(Object.prototype, t.parentId)
    )
      fail(contract.hierarchyErrors.parent);
    if (!taskById.has(t.parentId)) fail(contract.hierarchyErrors.missing);
    if (t.categoryId !== taskById.get(t.parentId)!.categoryId) fail(contract.hierarchyErrors.category);
    parents.set(t.id, t.parentId);
  }
  const depths = new Map<string, number>();
  for (const t of tasks) {
    const chain: string[] = [],
      seen = new Set<string>();
    let cursor: string | undefined = t.id;
    while (cursor !== undefined && !depths.has(cursor)) {
      if (seen.has(cursor)) fail(contract.hierarchyErrors.cycle);
      seen.add(cursor);
      chain.push(cursor);
      cursor = parents.get(cursor);
    }
    let depth = cursor === undefined ? 0 : depths.get(cursor)!;
    for (const id of chain.reverse()) depths.set(id, ++depth);
    if (depth > limits.taskDepth) fail(contract.hierarchyErrors.depth);
  }
  const summaries = new Set(parents.values());
  for (const id of summaries) {
    const task = taskById.get(id)!;
    if (
      !Array.isArray(task.assigneeIds) ||
      task.assigneeIds.length ||
      task.duration !== null ||
      ['allocations', 'participation', 'load'].some(field => task[field] !== undefined)
    )
      fail(contract.hierarchyErrors.assignment);
  }
  if (Array.isArray(b.plan) && b.plan.some(part => part && summaries.has(part.taskId)))
    fail(contract.hierarchyErrors.assignment);
  const allocations = new Map<string, number>();
  const allocationIds = new Set(taskIds);
  for (const t of tasks) {
    text(t.title, 160);
    text(t.code, 40, true);
    text(t.notes, limits.notes, true);
    if (!categoryIds.has(t.categoryId) || !contract.taskTypes.includes(t.type)) fail();
    const assignees = list(t.assigneeIds, limits.people);
    if (assignees.some(p => !personIds.has(p)) || new Set(assignees).size !== assignees.length) fail();
    if (t.load !== undefined) {
      for (const [id, value] of Object.entries(object(t.load))) {
        if (!assignees.includes(id)) fail();
        integer(value, 1, 100);
      }
    }
    const milestone = t.milestone === true;
    if (t.milestone !== undefined && !milestone) fail('마일스톤 값은 true여야 합니다.');
    if (milestone && (assignees.length || t.duration !== 0)) fail('마일스톤은 담당자 없이 기간 0일이어야 합니다.');
    if (!milestone && t.duration !== null) integer(t.duration, 1, limits.duration);
    if (t.earliestStart !== '') date(t.earliestStart);
    if (milestone && t.earliestStart === '') fail('마일스톤 날짜를 지정해 주세요.');
    for (const [field, maximum] of [
      ['owner', limits.taskOwner],
      ['deliverable', projectContract.dictionaryText],
      ['acceptance', projectContract.dictionaryText],
    ] as const)
      if (t[field] !== undefined && (typeof t[field] !== 'string' || Array.from(t[field]).length > maximum))
        fail(`${field}은 ${maximum}자 이내의 문자열이어야 합니다.`);
    if (t.status !== undefined && !['todo', 'doing', 'done'].includes(t.status)) fail();
    if (t.progress !== undefined) integer(t.progress, 0, 100);
    const participation = list(t.participation ?? [], assignees.length),
      seen = new Set();
    for (const row of participation) fields(row, 'participation');
    for (const raw of participation) {
      const p = object(raw);
      if (!assignees.includes(p.personId) || seen.has(p.personId) || !t.duration) fail();
      seen.add(p.personId);
      integer(p.startDay, 1, t.duration);
      integer(p.days, 1, t.duration - p.startDay + 1);
    }
    if (t.allocations !== undefined) {
      const rows = list(t.allocations, assignees.length),
        assigned = new Set();
      if (!rows.length || participation.length) fail();
      for (const raw of rows) {
        fields(raw, 'allocations');
        const a = object(raw);
        ids([a]);
        if (allocationIds.has(a.id)) fail();
        allocationIds.add(a.id);
        const owners = list(a.assigneeIds, 1);
        if (owners.length !== 1 || !assignees.includes(owners[0]) || assigned.has(owners[0])) fail();
        assigned.add(owners[0]);
        integer(a.duration, 1, limits.duration);
        if (a.earliestStart !== '') date(a.earliestStart);
        allocations.set(a.id, a.duration);
      }
      if (assigned.size !== assignees.length || t.duration !== Math.max(...rows.map(a => a.duration))) fail();
    } else allocations.set(t.id, assignees.length && t.duration !== null ? t.duration : 0);
  }
  for (const raw of [...leaves, ...reserved]) {
    const r = object(raw);
    if (!personIds.has(r.personId)) fail();
    date(r.start);
    date(r.end);
    text(r.label, 80);
    if (
      r.end < r.start ||
      Date.parse(r.end) - Date.parse(r.start) > limits.calendarSpan * 86400000 ||
      (r.reschedule !== undefined && typeof r.reschedule !== 'boolean')
    )
      fail();
  }
  for (const p of personIds) {
    const rows = reserved.filter(r => r.personId === p).sort((a, b) => a.start.localeCompare(b.start));
    if (rows.some((r, i) => i > 0 && r.start <= rows[i - 1].end)) fail('같은 담당자의 비워 두기 구간이 겹칩니다.');
  }
  const holidayDates = new Set<string>();
  for (const raw of holidays) {
    const h = object(raw);
    date(h.date);
    text(h.name, 80);
    if (holidayDates.has(h.date)) fail('같은 날짜의 회사 휴무일이 중복됩니다.');
    holidayDates.add(h.date);
  }
  if (b.plan !== undefined) {
    const totals = new Map<string, number>();
    for (const row of list(b.plan, contract.limits.plan)) fields(row, 'plan');
    for (const raw of list(b.plan, contract.limits.plan)) {
      const p = object(raw);
      if (!allocations.has(p.taskId)) fail();
      integer(p.days, 1, limits.duration);
      if (p.notBefore !== undefined) date(p.notBefore);
      totals.set(p.taskId, (totals.get(p.taskId) ?? 0) + p.days);
    }
    if ([...allocations].some(([id, days]) => (totals.get(id) ?? 0) !== days))
      fail('업무 기간과 배치된 근무일 수가 일치하지 않습니다.');
  }
}
