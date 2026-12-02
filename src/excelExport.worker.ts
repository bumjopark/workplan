import { buildExcel, type ExcelSnapshot } from './excelExport';

self.onmessage = async (event: MessageEvent<ExcelSnapshot>) => {
  try {
    const buffer = await buildExcel(event.data);
    self.postMessage({ buffer }, { transfer: [buffer] });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : '엑셀 파일을 만들지 못했어요. 다시 시도해 주세요.',
    });
  }
};
