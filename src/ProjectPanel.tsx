import { useEffect, useState } from 'react';
import type { BoardState } from './types';
import type { Commit } from './editing';
import { DocumentsPanel } from './DocumentsPanel';
import { WorkloadPanel } from './WorkloadPanel';
import './project.css';
import { LegacyDocuments } from './LegacyDocuments';
import type { WorkloadUnit } from './workloadView';

export default function ProjectPanel(props: {
  activity?: (signal: 'workload-monthly' | 'workload-tasks') => void;
  unit: WorkloadUnit;
  setUnit: (unit: WorkloadUnit) => void;
  tab: 'wbs' | 'workload';
  workspace: string;
  state: BoardState;
  canEdit: boolean;
  commit: Commit;
  busyChanged: (busy: boolean) => void;
  focus: (taskId: string, personId: string, date: string) => void;
}) {
  const [workBusy, setWorkBusy] = useState(false),
    [docBusy, setDocBusy] = useState(false);
  const { busyChanged } = props;
  useEffect(() => {
    busyChanged(workBusy || docBusy);
    return () => busyChanged(false);
  }, [workBusy, docBusy, busyChanged]);
  if (props.tab === 'wbs') return <DocumentsPanel {...props} kind="wbs" busyChanged={setDocBusy} />;
  return (
    <>
      <WorkloadPanel {...props} busyChanged={setWorkBusy} />
      {props.workspace !== 'demo' && props.state.access?.isOwner && (
        <LegacyDocuments
          label="이전 공수 문서"
          busyLabel="문서 작업을 마치거나 비교·미리보기를 닫은 뒤 접어 주세요."
          detail="예전에 만든 공수 문서의 조회·엑셀·공유 링크"
          busy={docBusy}
        >
          <DocumentsPanel {...props} kind="effort" busyChanged={setDocBusy} />
        </LegacyDocuments>
      )}
    </>
  );
}
