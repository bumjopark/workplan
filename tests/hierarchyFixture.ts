import type { Board, Task } from '../src/types';

export const hierarchyTask = (id: string, fields: Partial<Task> = {}): Task => ({
  id,
  title: id,
  type: 'BE',
  categoryId: 'c',
  code: '',
  notes: '',
  assigneeIds: [],
  duration: null,
  earliestStart: '',
  ...fields,
});
export const hierarchyBoard = (): Board => ({
  name: '계층 검수',
  startDate: '2026-10-05',
  isExample: false,
  people: [
    { id: 'p', name: '민수', color: '#5B8DEF' },
    { id: 'q', name: '지수', color: '#43A58F' },
  ],
  categories: [
    { id: 'c', name: '구현' },
    { id: 'other', name: '검수' },
  ],
  tasks: [
    hierarchyTask('A', {
      assigneeIds: ['p'],
      duration: 5,
      progress: 100,
      earliestStart: '2026-10-05',
      status: 'done',
      code: 'A-code',
      notes: '범위',
      owner: '책임자',
      deliverable: '산출물',
      acceptance: '완료 기준',
    }),
    hierarchyTask('B', { assigneeIds: ['p'], duration: 3, progress: 0 }),
    hierarchyTask('C', { categoryId: 'other', assigneeIds: ['q'], duration: 2 }),
    hierarchyTask('S'),
    hierarchyTask('T'),
  ],
  leaves: [],
  holidays: [],
});
