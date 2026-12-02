import { limits } from './boardContract';
import { uid, type Board, type Task } from './types';

export function parseTaskLines(text: string, remaining: number) {
  const lines = text
    .split(/\r\n|\n|\r/)
    .map((title, index) => ({ title: title.trim(), line: index + 1 }))
    .filter(item => item.title);
  const invalid = lines.find(item => item.title.length > 160 || item.title.includes('\t'));
  const error = invalid
    ? `${invalid.line}번째 줄: ${invalid.title.includes('\t') ? '업무명 한 열만 붙여넣어 주세요.' : '업무명은 160자 이내로 입력해 주세요.'}`
    : lines.length > remaining
      ? `이 워크스페이스에는 ${remaining}개까지 추가할 수 있어요. (최대 ${limits.tasks.toLocaleString('ko-KR')}개)`
      : '';
  return { titles: lines.map(item => item.title), error };
}

export function appendTaskLines(
  board: Board,
  text: string,
  template: Pick<Task, 'categoryId' | 'type' | 'notes'>,
  ids?: string[],
): Board {
  const parsed = parseTaskLines(text, limits.tasks - board.tasks.length);
  if (parsed.error || !parsed.titles.length) throw new Error(parsed.error || '업무를 한 줄에 하나씩 입력해 주세요.');
  const tasks = parsed.titles.map((title, index) => ({
    ...template,
    id: ids?.[index] ?? uid(),
    title,
    code: '',
    assigneeIds: [],
    duration: null,
    earliestStart: '',
  }));
  return { ...board, tasks: [...board.tasks, ...tasks] };
}
