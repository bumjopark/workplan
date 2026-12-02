import ExcelJS from 'exceljs';
import type { Board } from '../src/types';
export const importBoard = (): Board => ({
  name: '가져오기 검증',
  startDate: '2026-10-05',
  people: [{ id: 'p', name: '민수', color: '#5B8DEF', dailyMinutes: 480 }],
  categories: [{ id: 'cat', name: '기획' }],
  tasks: [
    {
      id: 'A',
      title: '요구사항 정리',
      categoryId: 'cat',
      code: 'REQ',
      type: '기획',
      notes: '',
      assigneeIds: ['p'],
      duration: 3,
      earliestStart: '2026-10-05',
      owner: '',
      deliverable: '초안',
      acceptance: '',
    },
  ],
  holidays: [{ date: '2026-10-09', name: '공통 휴무' }],
  leaves: [],
  isExample: false,
});
export const importRows = () => [
  ['번호', '업무명', '담당', '시작', '종료', '근무일', '책임', '산출물', '완료 기준'],
  ['1', '기획'],
  ['1.1', '요구사항 정리', '민수', '2026-10-05', '', 3, 'PM', '요구사항 정의서', '고객 승인'],
  ['1.2', '화면 설계', '민수, 지수', '2026.10.08', '2026/10/13', '', '', '화면 설계서'],
  ['1.3', '출시 보고', '마일스톤', '2026-10-30'],
  ['2', '개발'],
  ['2.1', '백엔드', '요약'],
  ['2.1.1', 'API 구현', '철수', new Date('2026-10-19T00:00:00Z'), '', 5],
  ['2.2', '테스트', '', '2026-10-26'],
];
export async function importXlsx(rows = importRows()) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('WBS');
  rows.forEach(row => sheet.addRow(row));
  sheet.getCell('D8').numFmt = 'yyyy-mm-dd';
  return Buffer.from(await book.xlsx.writeBuffer());
}
export const importFile = (buffer: Buffer, name = 'WBS.xlsx') => ({
  name,
  size: buffer.length,
  arrayBuffer: async () => new Uint8Array(buffer).buffer,
});
