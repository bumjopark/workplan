import type { Board, Task } from '../src/types';
export const scaleTask = (id: string, patch: Partial<Task> = {}): Task => ({
  id,
  title: `업무 ${id}`,
  categoryId: 'c',
  code: '',
  type: 'BE',
  notes: '',
  assigneeIds: ['p'],
  duration: 1,
  earliestStart: '2026-10-14',
  ...patch,
});
export const scaleBoard = (): Board => ({
  name: '배율 검증',
  startDate: '2026-10-01',
  people: [
    { id: 'p', name: '민수', color: '#5B8DEF' },
    { id: 'q', name: '지수', color: '#E5953B' },
  ],
  categories: [{ id: 'c', name: '프로젝트' }],
  tasks: [
    scaleTask('S', { title: '요약', assigneeIds: [], duration: null, earliestStart: '' }),
    scaleTask('A', { parentId: 'S', duration: 5, earliestStart: '2026-10-05' }),
    scaleTask('B', { duration: 8, earliestStart: '2027-12-01' }),
    scaleTask('C', { assigneeIds: ['q'] }),
    scaleTask('M', { title: '마일스톤', assigneeIds: [], duration: 0, milestone: true, earliestStart: '2026-10-15' }),
  ],
  holidays: [{ date: '2026-10-09', name: '공통 휴무' }],
  leaves: [],
  isExample: false,
});
