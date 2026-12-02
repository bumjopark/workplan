import { useEffect, useRef, useState } from 'react';
import type { ExcelSnapshot } from './excelExport';
import { saveFile, XLSX_TYPE } from './download';

export function useExcelExport(scope: string, notify: (text: string, error?: boolean) => void) {
  const [exporting, setExporting] = useState(false);
  const active = useRef<Worker | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    setExporting(false);
    return () => {
      active.current?.terminate();
      active.current = null;
      clearTimeout(timer.current);
    };
  }, [scope]);
  const exportExcel = (snapshot: ExcelSnapshot) => {
    if (active.current) return;
    const finish = () => {
      active.current?.terminate();
      active.current = null;
      clearTimeout(timer.current);
      setExporting(false);
    };
    const fail = (message: string) => {
      finish();
      notify(message, true);
    };
    try {
      const worker = new Worker(new URL('./excelExport.worker.ts', import.meta.url), { type: 'module' });
      active.current = worker;
      setExporting(true);
      worker.onmessage = (event: MessageEvent<{ buffer?: ArrayBuffer; error?: string }>) => {
        if (active.current !== worker) return;
        if (event.data.error || !event.data.buffer) {
          fail(event.data.error || '엑셀 파일을 만들지 못했어요. 다시 시도해 주세요.');
          return;
        }
        const title = snapshot.kind === 'workload' ? '인력·공수' : snapshot.kind === 'wbs' ? 'WBS' : '일정';
        saveFile(`${snapshot.board.name}_${title}_${snapshot.exportedOn}.xlsx`, event.data.buffer, XLSX_TYPE);
        finish();
        notify(
          `${snapshot.kind === 'workload' ? '인력·공수를' : snapshot.kind === 'wbs' ? 'WBS를' : '전체 일정을'} 엑셀로 내보냈어요.`,
        );
      };
      worker.onerror = () => fail('엑셀 파일을 만들지 못했어요. 다시 시도해 주세요.');
      timer.current = setTimeout(
        () => fail('엑셀 생성 시간이 초과됐어요. 다시 시도하거나 CSV로 다운로드해 주세요.'),
        120_000,
      );
      worker.postMessage(snapshot);
    } catch {
      fail('엑셀 파일을 만들지 못했어요. 다시 시도해 주세요.');
    }
  };
  return { exporting, exportExcel };
}
