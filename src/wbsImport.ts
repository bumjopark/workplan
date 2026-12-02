import { limits } from './boardContract';
import projectContract from '../shared/project_contract.json' with { type: 'json' };
import { equal } from './editing';
import { prepareEdit, calculateSchedule } from './scheduling';
import { placeTask, taskTree, taskRollups } from './taskHierarchy';
import { validateLocalBoard } from './validateLocalBoard';
import { addDays, isWeekend, hasAssignment, colors, uid, type Board, type BoardState, type Task } from './types';
import {
  cleanImportText,
  maxImportRows,
  type ImportSheet,
  type ImportMapping,
  type ImportField,
  type ImportRow,
} from './wbsImportFile';

export type ImportMessage = { row: number; message: string };
export type ImportPreviewRow = {
  row: number;
  path: string;
  taskId: string;
  action: string;
  start: string;
  end: string;
  days: number | null;
  changes: string[];
};
export type ImportPreview = {
  board: Board;
  schedule: BoardState['schedule'];
  errors: ImportMessage[];
  notices: ImportMessage[];
  rows: ImportPreviewRow[];
  categories: number;
  tasks: number;
  people: number;
  filled: number;
  fields: number;
  changed: boolean;
};
type ParsedRow = {
  row: number;
  source: ImportRow;
  title: string;
  category: string;
  number: string;
  depth: number;
  parent?: ParsedRow;
  summary: boolean;
  milestone: boolean;
  path: string[];
  taskId?: string;
};
const fieldLabels: Partial<Record<ImportField, string>> = {
  owner: '책임',
  deliverable: '산출물',
  acceptance: '완료 기준',
  notes: '메모',
};
function dateValue(text: string): string {
  if (!text) return '';
  const parts = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(text);
  const result = parts ? `${parts[1]}-${parts[2].padStart(2, '0')}-${parts[3].padStart(2, '0')}` : '';
  if (
    !result ||
    result < '2000-01-01' ||
    result > '2100-12-31' ||
    !Number.isFinite(Date.parse(result)) ||
    new Date(result).toISOString().slice(0, 10) !== result
  )
    throw new Error(`올바른 날짜가 아니에요: ${text} (2000~2100년)`);
  return result;
}

export function previewWbsImport(
  board: Board,
  sheet: ImportSheet,
  header: number,
  mapping: ImportMapping,
  unassigned = false,
): ImportPreview {
  const result: ImportPreview = {
    board,
    schedule: {},
    errors: [],
    notices: [],
    rows: [],
    categories: 0,
    tasks: 0,
    people: 0,
    filled: 0,
    fields: 0,
    changed: false,
  };
  const error = (row: number, message: string) => result.errors.push({ row, message });
  const notice = (row: number, message: string) => result.notices.push({ row, message });
  const cell = (r: ImportRow, key: ImportField) => (mapping[key] === undefined ? undefined : r.cells[mapping[key]!]);
  const text = (r: ImportRow, key: ImportField) => cleanImportText(cell(r, key)?.text ?? '').trim();
  if (sheet.error) {
    error(0, sheet.error);
    return result;
  }
  if (mapping.title === undefined) {
    error(header, '업무명 열을 선택해 주세요.');
    return result;
  }
  const data = sheet.rows.filter(r => r.row > header && r.cells.some(c => c?.text.trim()));
  if (data.length > maxImportRows) {
    error(0, `데이터는 ${maxImportRows.toLocaleString()}행까지 가져올 수 있어요.`);
    return result;
  }
  const ignored = sheet.rows
    .find(r => r.row === header)
    ?.cells.filter((_, i) => !Object.values(mapping).includes(i))
    .map(c => c?.text)
    .filter(Boolean);
  if (ignored?.length) notice(header, `맞추지 않은 열은 무시해요: ${ignored.join(', ')}`);
  const parsed: ParsedRow[] = [],
    categories = new Map<string, string>(),
    numbers = new Map<string, ParsedRow>();
  const stack = new Map<string, ParsedRow[]>();
  const paths = new Set<string>();
  for (const source of data) {
    const row = source.row,
      title = text(source, 'title');
    const number = text(source, 'number').replace(/^="(.*)"$/, '$1');
    const parts = number.split('.');
    const columnCategory = text(source, 'category');
    if (!title) error(row, '업무명이 비어 있어요.');
    if (Array.from(title).length > 160) error(row, '업무명은 160자 이내로 입력해 주세요.');
    if (number && !/^\d+(\.\d+)*$/.test(number)) error(row, `번호 형식을 확인해 주세요: ${number}`);
    const numberKey = JSON.stringify([mapping.category === undefined ? '' : columnCategory, number]);
    if (number && numbers.has(numberKey)) error(row, `번호가 중복돼요: ${number}`);
    if (number && parts.length === 1 && mapping.category === undefined) {
      if (categories.has(number)) error(row, `번호가 중복돼요: ${number}`);
      categories.set(number, title);
      if (Array.from(title).length > 80) error(row, '카테고리 이름은 80자 이내로 입력해 주세요.');
      continue;
    }
    let category =
      mapping.category === undefined ? (number ? (categories.get(parts[0]) ?? '') : '가져온 업무') : columnCategory;
    if (!category) {
      error(row, number ? `상위 카테고리 번호 ${parts[0]}가 없어요.` : '카테고리가 비어 있어요.');
      category = '가져온 업무';
    }
    if (Array.from(category).length > 80) error(row, '카테고리 이름은 80자 이내로 입력해 주세요.');
    const rawTitle = cleanImportText(cell(source, 'title')?.text ?? '');
    const indent = cell(source, 'title')?.indent ?? Math.floor((rawTitle.match(/^ */)?.[0].length ?? 0) / 2);
    const depth = number ? Math.max(1, parts.length - 1) : indent + 1;
    if (depth > limits.taskDepth) error(row, `업무 계층은 카테고리 아래 최대 ${limits.taskDepth}단계예요.`);
    const parentKey = JSON.stringify([
      mapping.category === undefined ? '' : columnCategory,
      parts.slice(0, -1).join('.'),
    ]);
    const parent = depth > 1 ? (number ? numbers.get(parentKey) : stack.get(category)?.[depth - 2]) : undefined;
    if (depth > 1 && !parent) error(row, `상위 ${number ? '번호 ' + parts.slice(0, -1).join('.') : '업무'}가 없어요.`);
    if (parent?.milestone) error(row, '마일스톤 아래에는 하위 업무를 둘 수 없어요.');
    const path = parent ? [...parent.path, title] : [category, title];
    if (paths.has(JSON.stringify(path))) error(row, `같은 업무 경로가 두 번 있어요: ${path.join(' › ')}`);
    paths.add(JSON.stringify(path));
    const item: ParsedRow = {
      row,
      source,
      title,
      category,
      number,
      depth,
      parent,
      summary: false,
      milestone: text(source, 'people') === '마일스톤',
      path,
    };
    if (parent) parent.summary = true;
    parsed.push(item);
    if (number) numbers.set(numberKey, item);
    const chain = stack.get(category) ?? [];
    chain.length = Math.max(0, depth - 1);
    chain.push(item);
    stack.set(category, chain);
  }
  let next = structuredClone(board);
  const oldPaths = new Map<string, Task[]>();
  const oldById = new Map(board.tasks.map(t => [t.id, t]));
  for (const row of taskTree(board)) {
    const path = [
      board.categories.find(c => c.id === row.task.categoryId)!.name.trim(),
      ...row.ancestors.map(id => oldById.get(id)!.title.trim()),
      row.task.title.trim(),
    ];
    const key = JSON.stringify(path);
    oldPaths.set(key, [...(oldPaths.get(key) ?? []), row.task]);
  }
  let prospectiveTasks = board.tasks.length;
  const transferredParents = new Set<string>();
  for (const item of parsed) {
    if (oldPaths.has(JSON.stringify(item.path))) continue;
    prospectiveTasks++;
    const parent = item.parent && oldPaths.get(JSON.stringify(item.parent.path))?.[0];
    if (parent && hasAssignment(parent) && !transferredParents.has(parent.id)) {
      prospectiveTasks++;
      transferredParents.add(parent.id);
    }
    if (prospectiveTasks > limits.tasks)
      error(item.row, `업무는 ${limits.tasks}개까지 만들 수 있어요. 배정을 옮길 첫 하위 업무도 포함해요.`);
  }
  const seenCategories = new Map(board.categories.map(c => [c.name.trim(), c.id]));
  for (const name of categories.values())
    if (!seenCategories.has(name) && name.trim()) {
      const id = uid();
      seenCategories.set(name, id);
      next.categories.push({ id, name });
      result.categories++;
      if (next.categories.length > limits.categories)
        error(
          data.find(r => text(r, 'title') === name)?.row ?? header,
          `카테고리는 ${limits.categories}개까지 만들 수 있어요.`,
        );
    }
  const definitions = ['owner', 'deliverable', 'acceptance', 'notes'] as const;
  const filledRows = new Set<number>();
  for (const item of parsed) {
    const { source, row, title } = item;
    if (board.categories.filter(c => c.name.trim() === item.category).length > 1)
      error(row, '현재 일정에 같은 이름의 카테고리가 여러 개 있어요. 먼저 이름을 구분해 주세요.');
    const values = Object.fromEntries(definitions.map(key => [key, text(source, key)])) as Record<
      (typeof definitions)[number],
      string
    >;
    for (const key of definitions) {
      const max = key === 'notes' ? limits.notes : key === 'owner' ? limits.taskOwner : projectContract.dictionaryText;
      if (Array.from(values[key]).length > max) error(row, `${fieldLabels[key]}은 ${max}자 이내로 입력해 주세요.`);
    }
    if (Array.from(text(source, 'code')).length > 40) error(row, '코드는 40자 이내로 입력해 주세요.');
    const found = oldPaths.get(JSON.stringify(item.path)) ?? [];
    if (found.length > 1) {
      error(row, '현재 일정에 같은 이름 경로의 업무가 여러 개 있어요. 먼저 이름을 구분해 주세요.');
      continue;
    }
    let start = '',
      end = '',
      days: number | null = null,
      progress: number | undefined,
      status: Task['status'];
    if (item.summary) {
      if (
        ['people', 'start', 'end', 'days', 'status', 'progress'].some(
          k => text(source, k as ImportField) && !(k === 'people' && text(source, 'people') === '요약'),
        )
      )
        notice(row, '요약 업무의 담당·날짜·근무일·상태·진행률은 하위 업무에서 계산하므로 파일 값을 무시해요.');
    } else {
      for (const field of ['start', 'end'] as const) {
        try {
          const date = dateValue(text(source, field));
          if (field === 'start') start = date;
          else end = date;
        } catch (e) {
          error(row, (e as Error).message);
        }
      }
      if (start && end && end < start) error(row, '종료일이 시작일보다 빨라요.');
      const rawDays = text(source, 'days');
      if (item.milestone) {
        start ||= end;
        days = 0;
        if (!start) error(row, '마일스톤 날짜가 없어요. 시작 또는 종료일을 입력해 주세요.');
      } else if (rawDays) {
        if (!/^\d+$/.test(rawDays) || +rawDays < 1 || +rawDays > limits.duration)
          error(row, `근무일은 1~${limits.duration} 사이의 정수여야 해요.`);
        else days = +rawDays;
      } else if (start && end && start <= end) {
        const holidays = new Set(board.holidays.map(h => h.date));
        days = 0;
        for (let d = start; d <= end && days <= limits.duration; d = addDays(d, 1))
          if (!isWeekend(d) && !holidays.has(d)) days++;
        if (!days || days > limits.duration) error(row, `계산한 공통 근무일은 1~${limits.duration} 사이여야 해요.`);
      }
      const rawStatus = text(source, 'status');
      if (rawStatus) {
        status = (
          { 대기: 'todo', 진행: 'doing', 완료: 'done', todo: 'todo', doing: 'doing', done: 'done' } as Record<
            string,
            Task['status']
          >
        )[rawStatus];
        if (!status) error(row, '상태는 대기·진행·완료 중 하나여야 해요.');
      }
      const rawProgress = text(source, 'progress'),
        progressCell = cell(source, 'progress');
      if (rawProgress) {
        progress =
          progressCell?.percent && progressCell.value !== undefined
            ? Math.round(progressCell.value * 100000000) / 1000000
            : Number(rawProgress.replace(/%$/, ''));
        if (!Number.isInteger(progress) || progress < 0 || progress > 100)
          error(row, '진행률은 0~100 사이의 정수여야 해요.');
      }
    }
    let task = found[0] && next.tasks.find(t => t.id === found[0].id);
    if (task) {
      item.taskId = task.id;
      const updates: Partial<Task> = {},
        changes: string[] = [];
      for (const key of definitions)
        if (!task[key]?.trim() && values[key]) {
          updates[key] = values[key];
          changes.push(fieldLabels[key]!);
        }
      if (changes.length) {
        filledRows.add(row);
        result.fields += changes.length;
        next = { ...next, tasks: next.tasks.map(t => (t.id === task!.id ? { ...t, ...updates } : t)) };
      }
      result.rows.push({
        row,
        path: item.path.join(' › '),
        taskId: task.id,
        action: changes.length ? `빈 칸 채우기: ${changes.join(', ')}` : '기존 업무 유지',
        start: '',
        end: '',
        days: task.duration,
        changes: [],
      });
      continue;
    }
    const names =
      item.summary || item.milestone
        ? []
        : text(source, 'people')
            .split(',')
            .map(s => s.trim())
            .filter(s => s && !['미배정', '요약'].includes(s));
    for (const name of names) if (Array.from(name).length > 40) error(row, '담당자 이름은 40자 이내로 입력해 주세요.');
    if (result.errors.length || !title || (item.parent && !item.parent.taskId)) continue;
    let categoryId = seenCategories.get(item.category);
    if (!categoryId) {
      categoryId = uid();
      seenCategories.set(item.category, categoryId);
      next.categories.push({ id: categoryId, name: item.category });
      result.categories++;
      if (next.categories.length > limits.categories)
        error(row, `카테고리는 ${limits.categories}개까지 만들 수 있어요.`);
    }
    const people: string[] = [];
    for (const name of [...new Set(names)]) {
      const matches = next.people.filter(p => p.name.trim() === name);
      if (matches.length > 1) {
        error(row, `담당자 ${name}의 이름이 중복돼요. 먼저 이름을 구분해 주세요.`);
        continue;
      }
      let person = matches[0];
      if (!person && !unassigned) {
        person = { id: uid(), name, color: colors[next.people.length % colors.length] };
        next.people.push(person);
        result.people++;
        notice(row, `새 담당자: ${name}`);
      }
      if (person) people.push(person.id);
      else notice(row, `${name}: 없는 이름은 미배정으로 가져와요.`);
    }
    if (next.people.length > limits.people) error(row, `담당자는 ${limits.people}명까지 만들 수 있어요.`);
    task = {
      id: uid(),
      title,
      categoryId,
      parentId: item.parent?.taskId ?? null,
      code: text(source, 'code'),
      type: '기타',
      notes: values.notes,
      assigneeIds: people,
      duration: days,
      earliestStart: start,
      ...(values.owner ? { owner: values.owner } : {}),
      ...(values.deliverable ? { deliverable: values.deliverable } : {}),
      ...(values.acceptance ? { acceptance: values.acceptance } : {}),
      ...(item.milestone ? { milestone: true as const } : {}),
      ...(status ? { status } : {}),
      ...(progress !== undefined ? { progress } : {}),
    };
    item.taskId = task.id;
    const parent = next.tasks.find(t => t.id === task!.parentId);
    try {
      if (parent?.milestone) throw new Error('마일스톤 아래에는 하위 업무를 둘 수 없어요.');
      if (parent && hasAssignment(parent)) {
        // First insert B independently, then move that existing task using D11, never the new-child transfer branch.
        const staged = prepareEdit(next, { ...next, tasks: [...next.tasks, { ...task, parentId: null }] });
        next = placeTask(
          staged,
          staged.tasks.find(t => t.id === task!.id)!,
          { parentId: parent.id, categoryId },
          uid(),
        ).board;
        result.tasks++;
        notice(row, `${parent.title}의 배정을 같은 이름의 하위 업무로 옮겨요`);
      } else {
        const tree = taskTree(next);
        const nested = parent
          ? new Set([parent.id, ...tree.filter(r => r.ancestors.includes(parent.id)).map(r => r.task.id)])
          : null;
        const last = next.tasks.reduce(
          (at, t, i) => (nested ? (nested.has(t.id) ? i : at) : t.categoryId === categoryId ? i : at),
          -1,
        );
        const tasks = [...next.tasks];
        tasks.splice(last < 0 ? tasks.length : last + 1, 0, task);
        next = prepareEdit(next, { ...next, tasks });
      }
      result.tasks++;
      if (next.tasks.length > limits.tasks) error(row, `업무는 ${limits.tasks}개까지 만들 수 있어요.`);
    } catch (e) {
      error(row, (e as Error).message);
    }
    result.rows.push({
      row,
      path: item.path.join(' › '),
      taskId: task.id,
      action: '새 업무',
      start: '',
      end: '',
      days,
      changes: [],
    });
  }
  result.filled = filledRows.size;
  if (!result.errors.length) {
    try {
      if (!equal(board, next)) next = prepareEdit(board, next);
      validateLocalBoard(next);
      result.schedule = calculateSchedule(next);
      const rollups = taskRollups(next, result.schedule);
      for (const row of result.rows) {
        const item = parsed.find(r => r.row === row.row)!;
        const task = next.tasks.find(t => t.id === row.taskId)!;
        const rollup = rollups.get(task.id);
        const span = rollup ?? result.schedule[task.id];
        row.start = task.milestone ? task.earliestStart : (span?.start ?? '');
        row.end = task.milestone ? task.earliestStart : (span?.end ?? '');
        row.days = rollup ? rollup.dates.length : task.milestone ? 0 : task.duration;
        if (item.summary) continue;
        for (const key of ['start', 'end'] as const) {
          const fileDate = text(item.source, key) ? dateValue(text(item.source, key)) : '';
          if (!item.summary && fileDate && row[key] && fileDate !== row[key]) {
            const label = key === 'start' ? '시작' : '종료';
            row.changes.push(
              `파일 ${label} ${fileDate.slice(5).replace('-', '/')} → 계산 ${row[key].slice(5).replace('-', '/')}`,
            );
          }
        }
      }
      result.board = next;
      result.changed = !equal(board, next);
    } catch (e) {
      error(0, (e as Error).message);
    }
  }
  return result;
}
