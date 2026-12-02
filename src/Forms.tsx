import { boardContract as contract, limits } from './boardContract';
import projectContract from '../shared/project_contract.json' with { type: 'json' };
import {
  deleteTaskTree,
  descendants,
  editTask,
  hierarchyMessages,
  statusLabels,
  taskRollups,
  taskTree,
  type TaskStatus,
} from './taskHierarchy';
import { fromMilestone, isWorkday, milestoneMessages, milestoneOffDay, toMilestone } from './milestones';
import { HierarchyNotice } from './HierarchyNotice';
import { LeaveScheduleOption } from './LeaveScheduleOption';
import { applyPersonChange } from './personChanges';
import { calculateSchedule } from './scheduling';
import { labelPersonPreview, type BoardPreview } from './personPreview';
import type { Commit } from './editing';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { Dialog } from './Dialog';
import { appendTaskLines, parseTaskLines } from './bulkTasks';
import { hasAssignment, shortDate, today, uid, type Board, type Leave, type Task } from './types';

type Base = { board: Board; commit: Commit; onClose: () => void; saving: boolean };

export function TaskForm({
  board,
  task,
  categoryId,
  parentId,
  commit,
  onClose,
  saving,
}: Base & { task?: Task; categoryId?: string; parentId?: string }) {
  const [draft, setDraft] = useState<Task>(
    task
      ? structuredClone(task)
      : {
          id: uid(),
          title: '',
          code: '',
          type: 'BE',
          categoryId: categoryId || board.categories[0]?.id || '__new',
          assigneeIds: [],
          duration: null,
          earliestStart: '',
          notes: '',
          ...(parentId ? { parentId } : {}),
        },
  );
  const [categoryName, setCategoryName] = useState('');
  const [newCategoryId] = useState(uid);
  const bulkIds = useRef<string[]>([]);
  const [bulk, setBulk] = useState(false);
  const [list, setList] = useState('');
  const parsed = parseTaskLines(list, limits.tasks - board.tasks.length);
  const [error, setError] = useState('');
  const [transferId] = useState(uid);
  const [deleting, setDeleting] = useState(false);
  const nested = task ? descendants(board, task.id) : new Set<string>();
  const parent = board.tasks.find(t => t.id === draft.parentId);
  const placementError = useMemo(() => {
    if (draft.categoryId === '__new') return '';
    try {
      editTask(
        board,
        {
          ...(task ?? {
            id: draft.id,
            title: '새 업무',
            code: '',
            notes: '',
            type: 'BE',
            assigneeIds: [],
            duration: null,
            earliestStart: '',
          }),
          ...(draft.milestone && !bulk
            ? { milestone: true, duration: 0, earliestStart: draft.earliestStart || board.startDate }
            : {}),
          categoryId: draft.categoryId,
          parentId: draft.parentId,
        },
        transferId,
      );
      return '';
    } catch (e) {
      return e instanceof Error ? e.message : '상위 업무를 확인해 주세요.';
    }
  }, [board, task, draft.id, draft.categoryId, draft.parentId, draft.milestone, draft.earliestStart, bulk, transferId]);
  const notice =
    placementError ||
    (parent && hasAssignment(parent)
      ? task || (draft.milestone && !bulk)
        ? hierarchyMessages.moveOnSave(parent.title, draft.title)
        : hierarchyMessages.create(parent.title)
      : '');
  // A summary's status is calculated from its children; only leaf tasks store one.
  const summaryStatus = task && nested.size ? taskRollups(board, {}).get(task.id)?.status : undefined;
  const milestoneBlock =
    task && !task.milestone
      ? nested.size
        ? milestoneMessages.summary
        : hasAssignment(task)
          ? milestoneMessages.assigned
          : ''
      : '';
  const dateChanged = !task?.milestone || task.earliestStart !== draft.earliestStart;
  const milestoneError =
    draft.milestone && !bulk
      ? !draft.earliestStart
        ? milestoneMessages.date
        : dateChanged && !isWorkday(board, draft.earliestStart)
          ? milestoneMessages.workdayOnly
          : ''
      : '';
  const patch = (part: Partial<Task>) => setDraft({ ...draft, ...part });
  async function submit(e: FormEvent) {
    e.preventDefault();
    let next = structuredClone(board);
    setError('');
    if (bulk && (parsed.error || !parsed.titles.length)) {
      setError(parsed.error || '업무를 한 줄에 하나씩 입력해 주세요.');
      return;
    }
    if (milestoneError) {
      setError(milestoneError);
      return;
    }
    let saved: Task = { ...draft, title: draft.title.trim(), code: draft.code.trim() };
    if (!bulk && saved.milestone) saved = toMilestone(saved, saved.earliestStart);
    else if (!bulk && task?.milestone) saved = fromMilestone(saved);
    if (!saved.milestone) delete saved.milestone;
    if (saved.categoryId === '__new') {
      const name = categoryName.trim() || (!board.categories.length ? '일반' : '');
      if (!name) {
        setError('카테고리 이름을 입력해 주세요.');
        return;
      }
      saved.categoryId = newCategoryId;
      next.categories.push({ id: saved.categoryId, name });
    }
    let successMessage: string | undefined;
    try {
      if (bulk) {
        while (bulkIds.current.length < parsed.titles.length) bulkIds.current.push(uid());
        const added = appendTaskLines(
          next,
          list,
          { categoryId: saved.categoryId, type: saved.type, notes: saved.notes },
          bulkIds.current,
        );
        for (const child of added.tasks.slice(next.tasks.length)) {
          const change = editTask(
            next,
            { ...child, ...(saved.parentId ? { parentId: saved.parentId } : {}) },
            transferId,
          );
          next = change.board;
          successMessage ??= change.savedMessage;
        }
      } else {
        const change = editTask(next, saved, transferId);
        next = change.board;
        successMessage = change.savedMessage;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '업무를 저장할 수 없어요.');
      return;
    }
    if (
      await commit(
        next,
        bulk ? `업무 ${parsed.titles.length}개 일괄 추가` : `${task ? '업무 수정' : '업무 추가'} · ${saved.title}`,
        { successMessage },
      )
    )
      onClose();
  }
  async function remove() {
    if (nested.size && !deleting) {
      setDeleting(true);
      return;
    }
    if (!nested.size && !confirm(`“${draft.title}” 업무를 목록에서 삭제할까요? 배정된 일정도 함께 삭제됩니다.`)) return;
    if (await commit(deleteTaskTree(board, draft.id), `업무 삭제 · ${draft.title}`)) onClose();
  }
  if (deleting)
    return (
      <Dialog
        title="요약 업무 삭제"
        subtitle={`‘${draft.title}’와 하위 업무 ${nested.size}개의 배정도 함께 삭제됩니다.`}
        onClose={() => setDeleting(false)}
      >
        <div className="form-body">
          <p>저장 알림의 되돌리기를 누르면 전체를 한 번에 복원할 수 있어요.</p>
          <div className="dialog-footer">
            <button className="button" disabled={saving} onClick={() => setDeleting(false)}>
              취소
            </button>
            <button className="button danger" disabled={saving} onClick={remove}>
              하위 {nested.size}개 포함 삭제
            </button>
          </div>
        </div>
      </Dialog>
    );
  return (
    <Dialog
      title={task ? '업무 수정' : bulk ? '여러 업무 추가' : '새 업무 추가'}
      subtitle="할 일을 먼저 적어 두세요. 담당자와 일정은 목록에서 따로 배정합니다."
      onClose={onClose}
    >
      <form onSubmit={submit} className="form-body">
        {!task && (
          <div className="task-create-mode" role="group" aria-label="업무 추가 방식">
            <button
              type="button"
              aria-pressed={!bulk}
              disabled={saving}
              onClick={() => {
                setBulk(false);
                setError('');
              }}
            >
              하나씩 추가
            </button>
            <button
              type="button"
              aria-pressed={bulk}
              disabled={saving}
              onClick={() => {
                if (!list && draft.title) setList(draft.title);
                setBulk(true);
                setError('');
              }}
            >
              여러 개 붙여넣기
            </button>
          </div>
        )}
        {bulk ? (
          <>
            <label>
              업무 목록 <span className="required">*</span>
              <textarea
                autoFocus
                aria-label="업무 목록 (한 줄에 하나)"
                required
                rows={7}
                maxLength={200000}
                placeholder={'로그인 화면 개발\nAPI 연동\n테스트 및 검수'}
                value={list}
                disabled={saving}
                onChange={e => {
                  setList(e.target.value);
                  setError('');
                }}
              />
            </label>
            <p className="bulk-task-count">{parsed.titles.length}개 업무 · 한 줄에 하나씩, 빈 줄은 제외합니다.</p>
            {parsed.error && (
              <p className="form-error" role="alert">
                {parsed.error}
              </p>
            )}
          </>
        ) : (
          <label>
            업무명 <span className="required">*</span>
            <input
              data-autofocus
              required
              maxLength={160}
              placeholder="어떤 일을 진행하나요?"
              readOnly={saving}
              value={draft.title}
              onChange={e => patch({ title: e.target.value })}
            />
          </label>
        )}
        <div className="form-grid">
          <label>
            카테고리
            <select
              value={draft.categoryId}
              disabled={saving}
              onChange={e => patch({ categoryId: e.target.value, ...(draft.parentId ? { parentId: null } : {}) })}
            >
              {board.categories.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="__new">{board.categories.length ? '+ 새 카테고리' : '일반'}</option>
            </select>
          </label>
          <label>
            업무 유형
            <select value={draft.type} disabled={saving} onChange={e => patch({ type: e.target.value })}>
              {contract.taskTypes.map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="task-parent-field">
          <label>
            상위 업무
            <select
              aria-label="상위 업무"
              value={draft.parentId ?? ''}
              disabled={saving}
              onChange={e => {
                const selected = board.tasks.find(t => t.id === e.target.value);
                patch({ parentId: selected?.id ?? null, ...(selected ? { categoryId: selected.categoryId } : {}) });
              }}
            >
              <option value="">없음 · 카테고리 바로 아래</option>
              {taskTree(board).map(row => (
                <option key={row.task.id} value={row.task.id}>
                  {row.number} {row.task.title}
                </option>
              ))}
            </select>
          </label>
          {notice && (
            <>
              <HierarchyNotice text={notice} warning={Boolean(placementError)} />
              <span role="status" className="sr-only reorder-instruction">
                {notice}
              </span>
            </>
          )}
        </div>
        {draft.categoryId === '__new' && (
          <label>
            새 카테고리 이름
            <input
              required={board.categories.length > 0}
              maxLength={80}
              readOnly={saving}
              value={categoryName}
              onChange={e => setCategoryName(e.target.value)}
              placeholder={board.categories.length ? '예: 서비스 공통' : '일반'}
            />
          </label>
        )}
        {!bulk && (
          <div className="form-grid task-kind-fields">
            <label>
              상태
              {summaryStatus ? (
                <span className="task-status-output">{statusLabels[summaryStatus]} · 하위 업무에서 계산</span>
              ) : (
                <select
                  aria-label="상태"
                  value={draft.status ?? 'todo'}
                  disabled={saving}
                  onChange={e => patch({ status: e.target.value as TaskStatus })}
                >
                  {(['todo', 'doing', 'done'] as const).map(value => (
                    <option key={value} value={value}>
                      {statusLabels[value]}
                    </option>
                  ))}
                </select>
              )}
            </label>
            <div className="task-milestone-field">
              <label className="checkbox-label" title={milestoneBlock || undefined}>
                <input
                  type="checkbox"
                  checked={Boolean(draft.milestone)}
                  disabled={saving || Boolean(milestoneBlock)}
                  aria-describedby={milestoneBlock ? 'milestone-block' : undefined}
                  onChange={e =>
                    patch(
                      e.target.checked
                        ? { milestone: true, earliestStart: task?.milestone ? task.earliestStart : draft.earliestStart }
                        : { milestone: undefined, earliestStart: task && !task.milestone ? task.earliestStart : '' },
                    )
                  }
                />
                마일스톤 (날짜 하나 · 기간 0일)
              </label>
              {milestoneBlock && (
                <small id="milestone-block" className="field-hint">
                  {milestoneBlock}
                </small>
              )}
              {draft.milestone && (
                <label>
                  마일스톤 날짜
                  <input
                    type="date"
                    required
                    min="2000-01-01"
                    max="2100-12-31"
                    readOnly={saving}
                    value={draft.earliestStart}
                    aria-invalid={Boolean(milestoneError) || undefined}
                    onChange={e => patch({ earliestStart: e.target.value })}
                  />
                </label>
              )}
              {draft.milestone && milestoneError && draft.earliestStart && (
                <small className="field-error" role="alert">
                  {milestoneError}
                </small>
              )}
              {draft.milestone && !milestoneError && milestoneOffDay(board, draft) && (
                <small className="field-hint">{milestoneMessages.offDay}</small>
              )}
            </div>
          </div>
        )}
        {!bulk && (
          <label>
            업무 코드
            <input
              maxLength={40}
              placeholder="예: F-241 (선택)"
              readOnly={saving}
              value={draft.code}
              onChange={e => patch({ code: e.target.value })}
            />
          </label>
        )}
        <label>
          {bulk ? '공통 메모' : '메모'}
          <textarea
            aria-label={bulk ? '공통 메모' : '메모'}
            rows={2}
            maxLength={limits.notes}
            placeholder="참고할 내용이나 링크를 남겨 주세요."
            readOnly={saving}
            value={draft.notes}
            onChange={e => patch({ notes: e.target.value })}
          />
        </label>
        {!bulk && (
          <>
            <label>
              책임
              <input
                maxLength={limits.taskOwner}
                readOnly={saving}
                value={draft.owner ?? ''}
                onChange={e => patch({ owner: e.target.value })}
                placeholder="업무 결과에 책임지는 사람 또는 역할"
              />
            </label>
            <label>
              산출물
              <textarea
                rows={2}
                maxLength={projectContract.dictionaryText}
                readOnly={saving}
                value={draft.deliverable ?? ''}
                onChange={e => patch({ deliverable: e.target.value })}
                placeholder="완료하면 남는 결과물"
              />
            </label>
            <label>
              완료 기준
              <textarea
                rows={2}
                maxLength={projectContract.dictionaryText}
                readOnly={saving}
                value={draft.acceptance ?? ''}
                onChange={e => patch({ acceptance: e.target.value })}
                placeholder="어떤 조건을 만족하면 완료인가요?"
              />
            </label>
          </>
        )}
        {error && (!bulk || error !== parsed.error) && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-footer">
          {task && (
            <button type="button" className="button danger-ghost" onClick={remove} disabled={saving}>
              <Trash2 size={15} />
              삭제
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="button" onClick={onClose} disabled={saving}>
            취소
          </button>
          <button type="submit" className="button primary" disabled={saving || Boolean(placementError)}>
            {saving ? '저장 중…' : task ? '변경 사항 저장' : bulk ? `${parsed.titles.length}개 업무 추가` : '업무 추가'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function LeaveForm({
  board,
  leave,
  initial,
  commit,
  onClose,
  onSaved = onClose,
  saving,
  floating = false,
  onPreview,
}: Base & {
  leave?: Leave;
  initial?: Leave;
  floating?: boolean;
  onSaved?: () => void;
  onPreview?: (preview: BoardPreview | null) => void;
}) {
  const [draft, setDraft] = useState<Leave>(
    initial ?? leave ?? { id: uid(), personId: board.people[0]?.id ?? '', start: today(), end: today(), label: '연차' },
  );
  const [error, setError] = useState('');
  const change = { mode: 'leave' as const, ...draft, editingId: leave?.id };
  const datesPreview = useMemo(() => {
    try {
      const data = applyPersonChange(board, { mode: 'leave', ...draft, label: '', editingId: leave?.id }).board;
      return { board: data, schedule: calculateSchedule(data) };
    } catch (failure) {
      return { error: failure instanceof Error ? failure.message : '휴가 날짜를 확인해 주세요.' };
    }
  }, [board, draft.personId, draft.start, draft.end, draft.id, draft.reschedule, leave?.id]);
  const preview = useMemo(() => {
    if (!datesPreview.board) return datesPreview;
    try {
      return labelPersonPreview(datesPreview, board, { mode: 'leave', label: draft.label, editingId: leave?.id });
    } catch (failure) {
      return { error: failure instanceof Error ? failure.message : '휴가 이름을 확인해 주세요.' };
    }
  }, [datesPreview, board, draft.label, leave?.id]);
  useEffect(() => {
    onPreview?.(preview.board ? preview : null);
    return () => onPreview?.(null);
  }, [preview, onPreview]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      if (
        await commit(
          applyPersonChange(board, change).board,
          `${leave ? '휴가 수정' : '휴가 등록'} · ${board.people.find(p => p.id === draft.personId)?.name} ${shortDate(draft.start)}`,
          { intent: { kind: 'person', change } },
        )
      )
        onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '휴가 날짜를 확인해 주세요.');
    }
  }
  return (
    <Dialog
      title={leave ? '휴가 수정' : '휴가 등록'}
      subtitle="휴가 기간과 일정 자동 조정 여부를 선택하세요."
      onClose={onClose}
      floating={floating}
    >
      <form className="form-body" onSubmit={submit}>
        <label>
          담당자
          <select
            required
            data-autofocus
            disabled={saving}
            value={draft.personId}
            onChange={e => setDraft({ ...draft, personId: e.target.value })}
          >
            <option value="" disabled>
              담당자 선택
            </option>
            {board.people.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          휴가 이름
          <input
            required
            maxLength={80}
            readOnly={saving}
            value={draft.label}
            onChange={e => setDraft({ ...draft, label: e.target.value })}
            placeholder="연차, 출장, 교육 등"
          />
        </label>
        <div className="form-grid">
          <label>
            시작일
            <input
              required
              type="date"
              min="2000-01-01"
              max="2100-12-31"
              readOnly={saving}
              value={draft.start}
              onChange={e =>
                setDraft({
                  ...draft,
                  start: e.target.value,
                  end: e.target.value > draft.end ? e.target.value : draft.end,
                })
              }
            />
          </label>
          <label>
            종료일
            <input
              required
              type="date"
              min={draft.start}
              max="2100-12-31"
              readOnly={saving}
              value={draft.end}
              onChange={e => setDraft({ ...draft, end: e.target.value })}
            />
          </label>
        </div>
        <LeaveScheduleOption
          checked={draft.reschedule !== false}
          disabled={saving}
          onChange={reschedule => setDraft({ ...draft, reschedule })}
        />
        {(error || preview.error) && (
          <p className="form-error" role="alert">
            {error || preview.error}
          </p>
        )}
        <div className="dialog-footer">
          {leave && (
            <button
              type="button"
              className="button danger-ghost"
              disabled={saving}
              onClick={async () => {
                const removal = { ...change, deleting: true };
                try {
                  if (
                    await commit(applyPersonChange(board, removal).board, '휴가 삭제', {
                      intent: { kind: 'person', change: removal },
                    })
                  )
                    onSaved();
                } catch (failure) {
                  setError(failure instanceof Error ? failure.message : '휴가를 삭제하지 못했어요.');
                }
              }}
            >
              <Trash2 size={15} />
              삭제
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="button" onClick={onClose}>
            취소
          </button>
          <button className="button primary" disabled={saving || !board.people.length || Boolean(preview.error)}>
            {saving ? '저장 중…' : '휴가 저장'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
