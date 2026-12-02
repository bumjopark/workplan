import type { Cell } from 'exceljs';

export const importFields = {
  number: ['WBS 번호', '번호', 'No', 'WBS'],
  category: ['카테고리', '분류'],
  title: ['업무명', '업무', '업무 / 산출물', '작업명', '항목'],
  people: ['담당자', '담당'],
  start: ['시작일', '시작', '목표 시작 (참고)'],
  end: ['종료일', '종료', '목표 종료 (참고)'],
  days: ['근무일', '기간(근무일)', '예정 작업일 (공수 아님)'],
  owner: ['책임', '책임 담당'],
  deliverable: ['산출물'],
  acceptance: ['완료 기준'],
  status: ['상태'],
  progress: ['진행률', '진행률(%)'],
  code: ['코드'],
  notes: ['메모', '범위 · 제외 사항 · 메모'],
} as const;
export type ImportField = keyof typeof importFields;
export type ImportMapping = Partial<Record<ImportField, number>>;
export type ImportCell = { text: string; indent?: number; percent?: boolean; value?: number };
export type ImportRow = { row: number; cells: ImportCell[] };
export type ImportSheet = { name: string; rows: ImportRow[]; error?: string };
export const maxImportBytes = 10 * 1024 * 1024;
export const maxImportRows = 5000;
const normalize = (s: string) => s.trim().replace(/\s+/g, '').toLowerCase();
export function matchColumns(row?: ImportRow): ImportMapping {
  const result: ImportMapping = {};
  for (const [key, names] of Object.entries(importFields)) {
    const index = row?.cells.findIndex(c => c && names.some(name => normalize(name) === normalize(c.text))) ?? -1;
    if (index >= 0) result[key as ImportField] = index;
  }
  return result;
}
export const findHeader = (rows: ImportRow[]) =>
  rows.find(r => Object.keys(matchColumns(r)).length >= 2)?.row ?? rows[0]?.row ?? 1;
export const cleanImportText = (text: string) => text.replace(/^'(?=\s*[=+@\-]|[\t\r])/, '');

// Quoted newlines are part of a cell, not a new record. Keep physical line numbers for errors.
export function parseImportCSV(text: string): ImportRow[] {
  const rows: ImportRow[] = [];
  let headerIndex = -1;
  let values: string[] = [],
    cell = '',
    quoted = false,
    afterQuote = false,
    line = 1,
    rowLine = 1;
  const pushCell = () => {
    values.push(cell);
    cell = '';
    afterQuote = false;
  };
  const pushRow = () => {
    pushCell();
    if (values.some(v => v.trim())) {
      const row = { row: rowLine, cells: values.map(text => ({ text })) };
      rows.push(row);
      if (headerIndex < 0 && Object.keys(matchColumns(row)).length >= 2) headerIndex = rows.length - 1;
      if (rows.length - Math.max(0, headerIndex) - 1 > maxImportRows)
        throw new Error(`데이터는 ${maxImportRows.toLocaleString()}행까지 가져올 수 있어요.`);
    }
    values = [];
  };
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        cell += c;
        if (c === '\n') line++;
      }
    } else if (c === '"' && cell === '' && !afterQuote) quoted = true;
    else if (c === ',') pushCell();
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      pushRow();
      line++;
      rowLine = line;
    } else if (afterQuote && !/\s/.test(c)) throw new Error(`${line}행: CSV 따옴표와 구분자를 확인해 주세요.`);
    else cell += c;
  }
  if (quoted) throw new Error(`${rowLine}행: 닫히지 않은 CSV 따옴표가 있어요.`);
  if (cell || values.length) pushRow();
  return rows;
}

function excelCell(cell: Cell): ImportCell {
  const value = cell.type === 6 ? cell.result : cell.value;
  if (value instanceof Date) return { text: value.toISOString().slice(0, 10), indent: cell.alignment?.indent };
  let text = cell.text;
  if (typeof value === 'number') {
    // Preserve visible trailing zeroes in numeric WBS identifiers (1.10 with 0.00).
    const format = cell.numFmt?.split(';')[0].replace(/\[[^\]]*\]|"[^"]*"/g, '');
    const decimals = format?.match(/^[#0,]+\.([0#]+)$/)?.[1];
    if (decimals)
      text = value.toFixed(decimals.length).replace(new RegExp(`0{0,${(decimals.match(/#/g) ?? []).length}}$`), '');
  }
  return {
    text,
    indent: cell.alignment?.indent,
    ...(typeof value === 'number' ? { value, percent: /%/.test(cell.numFmt) } : {}),
  };
}

const xmlText = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, code: string) => {
    if (code.startsWith('#'))
      return String.fromCodePoint(parseInt(code.slice(code[1] === 'x' ? 2 : 1), code[1] === 'x' ? 16 : 10));
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[code] ?? '';
  });

export async function readImportFile(file: Pick<File, 'name' | 'size' | 'arrayBuffer'>): Promise<ImportSheet[]> {
  if (file.size > maxImportBytes) throw new Error('파일은 10MB까지 가져올 수 있어요. 시트나 행을 나눠 주세요.');
  if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error('.xlsx 또는 .csv 파일을 선택해 주세요.');
  const bytes = await file.arrayBuffer();
  if (/\.csv$/i.test(file.name)) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('euc-kr', { fatal: true }).decode(bytes);
    }
    return [{ name: file.name, rows: parseImportCSV(text) }];
  }
  const load = () => Promise.all([import('jszip'), import('exceljs')]);
  let modules: Awaited<ReturnType<typeof load>>;
  try {
    modules = await load();
  } catch {
    throw new Error(
      '엑셀 파일을 읽는 데 필요한 화면 파일을 받지 못했어요. 새로고침한 뒤 다시 시도하거나 CSV로 저장해 가져와 주세요.',
    );
  }
  const [{ default: JSZip }, { default: ExcelJS }] = modules;
  const zip = await JSZip.loadAsync(bytes);
  const stringsXML = (await zip.file('xl/sharedStrings.xml')?.async('string')) ?? '';
  const strings = [...stringsXML.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m =>
    [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => xmlText(t[1])).join(''),
  );
  const excessive = new Map<string, string>();
  // Count data records before ExcelJS constructs cells, styles and merged ranges.
  for (const entry of Object.values(zip.files).filter(e => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))) {
    const xml = await entry.async('string');
    let header = 0,
      data = 0;
    for (const m of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      if (!/<(?:v|t)\b[^>]*>[^<]+/.test(m[2])) continue;
      const cells = [...m[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map(c => {
        const raw = c[2].match(/<v\b[^>]*>(.*?)<\/v>/)?.[1] ?? '';
        return {
          text: /\bt="s"/.test(c[1])
            ? (strings[Number(raw)] ?? '')
            : xmlText(c[2].match(/<t\b[^>]*>(.*?)<\/t>/)?.[1] ?? raw),
        };
      });
      if (!header && Object.keys(matchColumns({ row: 0, cells })).length >= 2) {
        header = 1;
        data = 0;
      } else data++;
    }
    // As in findHeader, use the first nonempty row when no two-column header is recognized.
    if (!header) data = Math.max(0, data - 1);
    if (data > maxImportRows) {
      excessive.set(
        entry.name,
        `데이터는 ${maxImportRows.toLocaleString()}행까지 가져올 수 있어요. 이 시트는 ${data.toLocaleString()}행이에요.`,
      );
      zip.file(
        entry.name,
        '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>',
      );
    }
  }
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((excessive.size ? await zip.generateAsync({ type: 'arraybuffer' }) : bytes) as never);
  return book.worksheets.map(sheet => {
    const rows: ImportRow[] = [];
    sheet.eachRow(row => {
      const cells: ImportCell[] = [];
      row.eachCell({ includeEmpty: true }, (cell, i) => {
        cells[i - 1] = excelCell(cell);
      });
      if (cells.some(c => c?.text.trim())) rows.push({ row: row.number, cells });
    });
    return { name: sheet.name, rows, error: excessive.get(`xl/worksheets/sheet${sheet.id}.xml`) };
  });
}
