import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import type { Board, ScheduledTask, Task } from './types';
import { statusLabels, taskRollups, taskTree } from './taskHierarchy';
import { milestoneMessages, milestoneOffDay } from './milestones';

export function TaskDetails({
  task,
  originalTitle,
  board,
  schedule,
  close,
}: {
  task?: Task;
  originalTitle: string;
  board: Board;
  schedule: Record<string, ScheduledTask>;
  close: () => void;
}) {
  const [updated, setUpdated] = useState(false);
  const rollup = task && taskRollups(board, schedule).get(task.id);
  const scheduled = rollup ? (rollup.start ? rollup : undefined) : task && schedule[task.id];
  const row = task && taskTree(board).find(row => row.task.id === task.id);
  const content = JSON.stringify({ task, scheduled });
  const previous = useRef(content);
  useEffect(() => {
    if (previous.current !== content) setUpdated(true);
    previous.current = content;
  }, [content]);
  if (!task)
    return (
      <Dialog title={originalTitle} subtitle="공유된 일정의 상세 내용입니다." onClose={close}>
        <div className="form-body">
          <p role="status">이 업무가 삭제됐어요. 최신 일정에서 다른 업무를 확인해 주세요.</p>
          <button className="button primary" onClick={close}>
            닫기
          </button>
        </div>
      </Dialog>
    );
  return (
    <Dialog title={task.title} subtitle="공유된 일정의 상세 내용입니다." onClose={close}>
      <div className="form-body">
        {updated && (
          <p role="status" className="document-message">
            다른 사람의 변경을 반영한 최신 내용이에요.
          </p>
        )}
        <dl className="task-details">
          <dt>WBS 번호</dt>
          <dd>{row?.number}</dd>
          <dt>상위 업무</dt>
          <dd>{board.tasks.find(t => t.id === task.parentId)?.title ?? '없음'}</dd>
          <dt>카테고리</dt>
          <dd>{board.categories.find(c => c.id === task.categoryId)?.name}</dd>
          <dt>상태</dt>
          <dd>
            {statusLabels[rollup ? rollup.status : (task.status ?? 'todo')]}
            {rollup ? ' · 하위 업무에서 계산' : ''}
          </dd>
          {task.milestone ? (
            <>
              <dt>마일스톤</dt>
              <dd>
                {task.earliestStart}
                {milestoneOffDay(board, task) ? ` · ${milestoneMessages.offDay}` : ''}
              </dd>
            </>
          ) : (
            <>
              <dt>담당자</dt>
              <dd>
                {rollup
                  ? '요약 업무 · 하위 업무에서 배정'
                  : task.assigneeIds.map(id => board.people.find(p => p.id === id)?.name).join(', ') || '미배정'}
              </dd>
              <dt>일정</dt>
              <dd>{scheduled ? `${scheduled.start} → ${scheduled.end}` : '미정'}</dd>
              <dt>진행률</dt>
              <dd>{rollup ? rollup.progress : (task.progress ?? 0)}%</dd>
            </>
          )}
          <dt>책임</dt>
          <dd>{task.owner || '미정'}</dd>
          <dt>산출물</dt>
          <dd>{task.deliverable || '미정'}</dd>
          <dt>완료 기준</dt>
          <dd>{task.acceptance || '미정'}</dd>
          {task.code && (
            <>
              <dt>코드</dt>
              <dd>{task.code}</dd>
            </>
          )}
          <dt>메모</dt>
          <dd>{task.notes || '등록된 메모가 없어요.'}</dd>
        </dl>
        <div className="dialog-footer">
          <button className="button primary" onClick={close}>
            닫기
          </button>
        </div>
      </div>
    </Dialog>
  );
}
