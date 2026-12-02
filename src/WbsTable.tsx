import { useMemo, type ReactNode } from 'react';
import { useInlineEditor } from './inlineEditing';
import { ChevronDown, ChevronRight, Diamond, Download, LoaderCircle, Pencil, Plus, TriangleAlert } from 'lucide-react';
import projectContract from '../shared/project_contract.json' with { type: 'json' };
import { limits } from './boardContract';
import type { DayAnchor } from './DayPopover';
import { InlineCell } from './InlineCell';
import { durationProblem, simpleAssignment } from './inlineEdits';
import { isWorkday, milestoneMessages, milestoneOffDay } from './milestones';
import { childBlock, statusLabels, taskCollapseKey, taskRollups, taskTree, type TaskStatus } from './taskHierarchy';
import { personNames, type BoardState, type Task } from './types';
import './wbs.css';

const textFields = {
  owner: { label: '책임', max: limits.taskOwner, multiline: false },
  deliverable: { label: '산출물', max: projectContract.dictionaryText, multiline: true },
  acceptance: { label: '완료 기준', max: projectContract.dictionaryText, multiline: true },
} as const;
type TextField = keyof typeof textFields;

const progressProblem = (text: string) =>
  /^\d+$/.test(text.trim()) && Number(text) <= 100 ? '' : '진행률을 0~100 사이의 정수로 입력해 주세요.';

// The WBS view of the same task tree the schedule shows. Edits save to the schedule directly.
export function WbsTable({
  state,
  canEdit,
  saving,
  collapsed,
  toggle,
  openTask,
  addTask,
  assign,
  exportWbs,
  importWbs,
  exporting,
  legacy,
}: {
  state: BoardState;
  canEdit: boolean;
  saving: boolean;
  collapsed: Set<string>;
  toggle: (id: string) => void;
  openTask: (task: Task) => void;
  addTask: (categoryId?: string, parentId?: string) => void;
  assign: (task: Task, anchor: DayAnchor) => void;
  exportWbs: () => void;
  importWbs: () => void;
  exporting: boolean;
  legacy?: ReactNode;
}) {
  const { data: board, schedule } = state;
  const editor = useInlineEditor();
  const tree = useMemo(() => taskTree(board), [board]);
  const rollups = useMemo(() => taskRollups(board, schedule), [board, schedule]);
  const disabled = !canEdit || (saving && !editor.active);
  const withCurrentTask = (id: string, action: (task: Task) => void) => {
    const task = editor.current()?.data.tasks.find(task => task.id === id);
    if (task) action(task);
  };
  const anchor = (element: HTMLElement): DayAnchor => {
    const r = element.getBoundingClientRect();
    return { x: r.left, y: r.bottom, top: r.top };
  };
  // ↑↓ move to the same column in the nearest row that has an editable cell there.
  const navigate = (from: HTMLElement, direction: 'up' | 'down') => {
    const cell = from.closest<HTMLElement>('td[data-col]');
    let row = cell?.parentElement;
    while (row) {
      row = (direction === 'up' ? row.previousElementSibling : row.nextElementSibling) as HTMLElement | null;
      const target = row?.querySelector<HTMLElement>(`td[data-col="${cell!.dataset.col}"] .inline-cell:not(:disabled)`);
      if (target) {
        target.focus();
        return;
      }
    }
  };
  return (
    <section className="wbs-panel" aria-label="WBS">
      <div className="project-panel-heading">
        <div>
          <h1>업무 구조 · WBS</h1>
          <p>
            일정과 같은 업무 트리예요. 칸을 눌러 바로 고치면 일정에 저장돼요. 순서와 상위 업무는 일정 화면의 손잡이나
            업무 정보에서 바꿔요.
          </p>
        </div>
        <div className="wbs-actions">
          {canEdit && (
            <button className="button" disabled={saving} onClick={importWbs}>
              엑셀 WBS 가져오기
            </button>
          )}
          {canEdit && (
            <button className="button" disabled={saving} onClick={() => addTask()}>
              <Plus size={15} />
              업무 추가
            </button>
          )}
          <button className="button" disabled={exporting} aria-busy={exporting} onClick={exportWbs}>
            {exporting ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />}
            {exporting ? '엑셀 만드는 중…' : 'WBS 엑셀 다운로드'}
          </button>
        </div>
      </div>
      <div className="wbs-scroll">
        <table className="wbs-table">
          <thead>
            <tr>
              <th scope="col">번호</th>
              <th scope="col">업무명</th>
              <th scope="col">상태</th>
              <th scope="col">담당</th>
              <th scope="col">시작</th>
              <th scope="col">종료</th>
              <th scope="col">근무일</th>
              <th scope="col">진행률</th>
              <th scope="col">책임</th>
              <th scope="col">산출물</th>
              <th scope="col">완료 기준</th>
            </tr>
          </thead>
          <tbody>
            {board.categories.map((category, index) => {
              const closed = collapsed.has(category.id);
              const rows = tree.filter(
                row =>
                  row.task.categoryId === category.id && !row.ancestors.some(id => collapsed.has(taskCollapseKey(id))),
              );
              return [
                <tr className="wbs-category-row" key={category.id} data-category-id={category.id}>
                  <td>{index + 1}</td>
                  <td colSpan={10}>
                    <div className="wbs-category">
                      <button
                        type="button"
                        className="wbs-toggle"
                        aria-expanded={!closed}
                        aria-label={`${category.name} 카테고리 ${closed ? '펼치기' : '접기'}`}
                        onClick={async () => {
                          if (await editor.leave()) toggle(category.id);
                        }}
                      >
                        {closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      </button>
                      <strong>{category.name}</strong>
                      {canEdit && (
                        <button
                          type="button"
                          className="icon-button wbs-row-add"
                          disabled={saving}
                          aria-label={`${category.name}에 업무 추가`}
                          title="업무 추가"
                          onClick={() => addTask(category.id)}
                        >
                          <Plus size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>,
                ...(closed ? [] : rows).map(row => {
                  const { task } = row;
                  const assignAt = (element: HTMLElement) =>
                    withCurrentTask(task.id, current => assign(current, anchor(element)));
                  const rollup = rollups.get(task.id);
                  const scheduled = schedule[task.id];
                  const milestone = Boolean(task.milestone);
                  const status: TaskStatus = rollup ? rollup.status : (task.status ?? 'todo');
                  const simple = simpleAssignment(task);
                  const leaf = !rollup && !milestone;
                  const blocked = childBlock(board, row);
                  const offDay = milestoneOffDay(board, task);
                  const start = rollup ? rollup.start : milestone ? task.earliestStart : scheduled?.start;
                  const end = rollup ? rollup.end : milestone ? task.earliestStart : scheduled?.end;
                  const days = rollup ? rollup.dates.length : milestone ? 0 : task.duration;
                  const popoverReason = task.assigneeIds.length
                    ? '담당자별로 나눈 배정은 배정 창에서 고쳐요.'
                    : '담당자와 근무일을 함께 정해요.';
                  return (
                    <tr
                      key={task.id}
                      className={`wbs-row${rollup ? ' wbs-summary' : ''}${milestone ? ' wbs-milestone' : ''}`}
                      data-task-id={task.id}
                      data-depth={row.depth}
                      data-wbs-number={row.number}
                    >
                      <td className="wbs-number">{row.number}</td>
                      <td data-col="title" className="wbs-title-cell">
                        <div className="wbs-title" style={{ paddingLeft: (row.depth - 1) * 16 }}>
                          {rollup ? (
                            <button
                              type="button"
                              className="wbs-toggle"
                              aria-expanded={!collapsed.has(taskCollapseKey(task.id))}
                              aria-label={`${task.title} 하위 업무 ${collapsed.has(taskCollapseKey(task.id)) ? '펼치기' : '접기'}`}
                              onClick={async () => {
                                if (await editor.leave()) toggle(taskCollapseKey(task.id));
                              }}
                            >
                              {collapsed.has(taskCollapseKey(task.id)) ? (
                                <ChevronRight size={14} />
                              ) : (
                                <ChevronDown size={14} />
                              )}
                            </button>
                          ) : (
                            <span className="wbs-toggle-space" />
                          )}
                          {milestone && <Diamond className="wbs-milestone-icon" size={12} aria-hidden="true" />}
                          <InlineCell
                            className="wbs-text"
                            label={`${task.title} 업무명`}
                            display={task.title}
                            value={task.title}
                            maxLength={160}
                            editable
                            disabled={disabled}
                            onNavigate={navigate}
                            validate={value => (value.trim() ? '' : '업무명을 입력해 주세요.')}
                            edit={{ taskId: task.id, field: 'title' }}
                          />
                          <span className="wbs-row-tools">
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`${task.title} ${canEdit ? '업무 정보 편집' : '업무 상세 보기'}`}
                              title={canEdit ? '업무 정보 편집' : '업무 상세 보기'}
                              onClick={async () => {
                                if (await editor.leave()) withCurrentTask(task.id, openTask);
                              }}
                            >
                              <Pencil size={13} />
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                className="icon-button wbs-row-add"
                                disabled={saving}
                                aria-disabled={Boolean(blocked) || undefined}
                                aria-label={`${task.title}에 하위 업무 추가${blocked ? ` · ${blocked}` : ''}`}
                                title={blocked || '하위 업무 추가'}
                                onClick={() => {
                                  if (!blocked) addTask(task.categoryId, task.id);
                                }}
                              >
                                <Plus size={13} />
                              </button>
                            )}
                          </span>
                        </div>
                      </td>
                      <td data-col="status">
                        {rollup || !canEdit ? (
                          <span
                            className={`wbs-status status-${status}`}
                            title={rollup ? '하위 업무에서 계산' : undefined}
                          >
                            {statusLabels[status]}
                          </span>
                        ) : (
                          <InlineCell
                            label={`${task.title} 상태 ${statusLabels[status]}`}
                            type="status"
                            value={status}
                            display={statusLabels[status]}
                            className={`wbs-status status-${status}`}
                            editable
                            disabled={disabled}
                            onNavigate={navigate}
                            edit={{ taskId: task.id, field: 'status' }}
                          />
                        )}
                      </td>
                      <td data-col="people">
                        {leaf && canEdit ? (
                          <button
                            type="button"
                            className="inline-cell wbs-people"
                            aria-label={`${task.title} 배정 ${scheduled ? '변경' : '하기'}`}
                            disabled={disabled}
                            onKeyDown={event => {
                              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                                event.preventDefault();
                                navigate(event.currentTarget, event.key === 'ArrowUp' ? 'up' : 'down');
                              }
                            }}
                            onClick={async event => {
                              const element = event.currentTarget;
                              if (await editor.leave()) assignAt(element);
                            }}
                          >
                            {personNames(board, task.assigneeIds) || <span className="wbs-muted">배정</span>}
                          </button>
                        ) : (
                          <span className={rollup || milestone ? 'wbs-muted' : undefined}>
                            {rollup
                              ? '요약'
                              : milestone
                                ? '마일스톤'
                                : personNames(board, task.assigneeIds) || '미배정'}
                          </span>
                        )}
                      </td>
                      <td data-col="start">
                        {canEdit && milestone ? (
                          <InlineCell
                            label={`${task.title} 마일스톤 날짜`}
                            display={
                              <>
                                {task.earliestStart || '날짜 없음'}
                                {offDay && (
                                  <span className="milestone-warning" title={milestoneMessages.offDay}>
                                    <TriangleAlert size={12} aria-hidden="true" />
                                  </span>
                                )}
                              </>
                            }
                            title={offDay ? milestoneMessages.offDay : undefined}
                            value={task.earliestStart}
                            type="date"
                            min="2000-01-01"
                            max="2100-12-31"
                            editable
                            disabled={disabled}
                            onNavigate={navigate}
                            validate={value =>
                              !value
                                ? milestoneMessages.date
                                : value !== task.earliestStart && !isWorkday(board, value)
                                  ? milestoneMessages.workdayOnly
                                  : ''
                            }
                            edit={{ taskId: task.id, field: 'milestoneDate' }}
                          />
                        ) : canEdit && leaf ? (
                          <InlineCell
                            label={`${task.title} 시작일`}
                            title={simple ? undefined : popoverReason}
                            display={start ?? <span className="wbs-muted">미배정</span>}
                            value={start ?? ''}
                            type="date"
                            min="2000-01-01"
                            max="2100-12-31"
                            editable={simple}
                            disabled={disabled}
                            onNavigate={navigate}
                            fallback={assignAt}
                            validate={value => (value ? '' : '시작일을 입력해 주세요.')}
                            edit={{ taskId: task.id, field: 'start' }}
                          />
                        ) : (
                          <span>
                            {start ?? '—'}
                            {offDay && (
                              <span className="milestone-warning" title={milestoneMessages.offDay}>
                                <TriangleAlert size={12} aria-hidden="true" />
                                <span className="sr-only">{milestoneMessages.offDay}</span>
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      <td data-col="end">{end ?? '—'}</td>
                      <td data-col="days">
                        {canEdit && leaf ? (
                          <InlineCell
                            label={`${task.title} 근무일`}
                            title={simple ? undefined : popoverReason}
                            display={days ?? '—'}
                            value={String(task.duration ?? '')}
                            type="number"
                            min={1}
                            max={limits.duration}
                            editable={simple}
                            disabled={disabled}
                            onNavigate={navigate}
                            fallback={assignAt}
                            validate={durationProblem}
                            edit={{ taskId: task.id, field: 'duration' }}
                          />
                        ) : (
                          <span>{days ?? '—'}</span>
                        )}
                      </td>
                      <td data-col="progress">
                        {canEdit && leaf ? (
                          <InlineCell
                            label={`${task.title} 진행률`}
                            display={`${task.progress ?? 0}%`}
                            value={String(task.progress ?? 0)}
                            type="number"
                            min={0}
                            max={100}
                            editable
                            disabled={disabled}
                            onNavigate={navigate}
                            validate={progressProblem}
                            edit={{ taskId: task.id, field: 'progress' }}
                          />
                        ) : (
                          <span title={rollup ? '배정된 하위 업무의 근무일로 가중 평균' : undefined}>
                            {milestone ? '—' : `${rollup ? rollup.progress : (task.progress ?? 0)}%`}
                          </span>
                        )}
                      </td>
                      {(Object.keys(textFields) as TextField[]).map(field => (
                        <td data-col={field} key={field} className="wbs-definition">
                          {canEdit ? (
                            <InlineCell
                              className="wbs-text"
                              label={`${task.title} ${textFields[field].label}`}
                              display={task[field] || <span className="wbs-muted">—</span>}
                              value={task[field] ?? ''}
                              type={textFields[field].multiline ? 'textarea' : 'text'}
                              maxLength={textFields[field].max}
                              editable
                              disabled={disabled}
                              onNavigate={navigate}
                              edit={{ taskId: task.id, field: field }}
                            />
                          ) : (
                            <span>{task[field] || '—'}</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                }),
              ];
            })}
          </tbody>
        </table>
        {!board.tasks.length && (
          <p className="wbs-empty">아직 업무가 없어요. 업무를 추가하면 여기에 WBS가 만들어져요.</p>
        )}
      </div>
      {legacy}
    </section>
  );
}
