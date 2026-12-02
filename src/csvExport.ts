import { personNames, type Board, type BoardState } from './types';
import { taskRollups, taskTree } from './taskHierarchy';

// Keep one row per task. Extra columns preserve large person/date lists without
// exceeding Excel's 32,767 UTF-16 code-unit cell limit or truncating dates.
export function scheduleCSV(board: Board, schedule: BoardState['schedule']) {
  const tree = taskTree(board),
    rollups = taskRollups(board, schedule);
  const details = tree.map(({ task }) => {
    const chunks = [''];
    for (const id of task.assigneeIds) {
      const value = `${board.people.find(person => person.id === id)?.name ?? id}: ${(schedule[task.id]?.personDates?.[id] ?? schedule[task.id]?.dates ?? []).join(' / ')}`;
      const last = chunks.length - 1;
      if (chunks[last].length + value.length + 2 > 32000) chunks.push(value);
      else chunks[last] += (chunks[last] ? '; ' : '') + value;
    }
    return chunks;
  });
  const columns = Math.max(1, ...details.map(parts => parts.length));
  const headers = [
    'WBS 번호',
    '카테고리',
    '코드',
    '유형',
    '업무',
    '담당자',
    '담당자별 투입일',
    '기간(근무일)',
    '시작일',
    '종료일',
    '진행률(%)',
    '메모',
    ...Array.from({ length: columns - 1 }, (_, i) => `담당자별 투입일 (계속 ${i + 2})`),
  ];
  const rows = tree.map(({ task, number, depth }, i) => [
    number,
    board.categories.find(c => c.id === task.categoryId)?.name,
    task.code,
    task.type,
    '  '.repeat(depth - 1) + task.title,
    task.milestone ? '마일스톤' : personNames(board, task.assigneeIds),
    details[i][0],
    task.duration ?? '',
    (rollups.has(task.id)
      ? rollups.get(task.id)?.start
      : task.milestone
        ? task.earliestStart
        : schedule[task.id]?.start) ?? '',
    (rollups.has(task.id) ? rollups.get(task.id)?.end : task.milestone ? task.earliestStart : schedule[task.id]?.end) ??
      '',
    rollups.get(task.id)?.progress ?? task.progress ?? 0,
    task.notes,
    ...Array.from({ length: columns - 1 }, (_, j) => details[i][j + 1] ?? ''),
  ]);
  const cell = (value: unknown) => {
    let text = String(value ?? '');
    if (/^\s*[=+@\-]|^[\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  // Spreadsheets read 1.10 as the number 1.1 and 1.2 as a date. A text formula keeps
  // the WBS number as written; it is generated from digits and dots, never user text.
  const wbs = (number: unknown) => (/^\d+(\.\d+)*$/.test(String(number)) ? `"=""${number}"""` : cell(number));
  return (
    '\uFEFF' +
    [headers.map(cell), ...rows.map(([number, ...rest]) => [wbs(number), ...rest.map(cell)])]
      .map(row => row.join(','))
      .join('\r\n')
  );
}
