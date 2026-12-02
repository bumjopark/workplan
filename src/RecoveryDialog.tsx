import { useMemo, useState } from 'react';
import { Copy, FileText } from 'lucide-react';
import { Dialog } from './Dialog';
import { describeDraft, equal, recoverDraft, type Commit, type RecoveryDraft } from './editing';
import { calculateSchedule } from './scheduling';
import { ScheduleChangeList } from './ScheduleChanges';
import type { BoardState } from './types';
import { limits } from './boardContract';
export function RecoveryDialog({
  draft,
  stored,
  shared,
  updateDraft,
  current,
  saving,
  commit,
  discard,
  onClose,
}: {
  draft: RecoveryDraft;
  stored: boolean;
  shared: boolean;
  updateDraft: (draft: RecoveryDraft) => void;
  current: BoardState;
  saving: boolean;
  commit: Commit;
  discard: () => void;
  onClose: () => void;
}) {
  const [reviewRevision, setReviewRevision] = useState<number>(),
    [copyNotice, setCopyNotice] = useState('');
  const text = useMemo(() => describeDraft(draft), [draft]);
  const latestText = useMemo(
    () =>
      describeDraft({
        ...draft,
        base: draft.data,
        data: current.data,
        description: '내 초안과 다른 최신 값',
        intent: undefined,
      }),
    [draft, current.data],
  );
  const [merged, setMerged] = useState<Record<string, string>>({});
  const conflicts = useMemo(() => {
    const previous = new Map(draft.base.tasks.map(t => [t.id, t]));
    const live = new Map(current.data.tasks.map(t => [t.id, t]));
    return draft.data.tasks.flatMap(task => {
      const before = previous.get(task.id),
        latest = live.get(task.id);
      if (!before || !latest || draft.intent || draft.restore || draft.uncertain) return [];
      return (['title', 'code', 'notes'] as const)
        .filter(
          field =>
            !equal(before[field], task[field]) &&
            !equal(before[field], latest[field]) &&
            !equal(task[field], latest[field]),
        )
        .map(field => ({
          task,
          latest,
          field,
          label: { title: '업무명', code: '업무 코드', notes: '메모' }[field],
          key: `${task.id}:${field}`,
        }));
    });
  }, [draft, current.data]);
  const resolve = () => {
    const next = structuredClone(draft);
    for (const conflict of conflicts) {
      next.base.tasks.find(t => t.id === conflict.task.id)![conflict.field] = conflict.latest[conflict.field];
      next.data.tasks.find(t => t.id === conflict.task.id)![conflict.field] =
        merged[conflict.key] ?? conflict.task[conflict.field];
    }
    updateDraft(next);
    setReviewRevision(undefined);
    setMerged({});
  };
  const preview = useMemo(() => {
    if (reviewRevision !== current.revision) return null;
    try {
      const board = recoverDraft(draft, current.data);
      return { board, schedule: calculateSchedule(board), unchanged: equal(board, current.data) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : '초안을 최신 일정에 적용할 수 없어요.' };
    }
  }, [draft, current, reviewRevision]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyNotice('초안을 복사했어요.');
    } catch {
      setCopyNotice('아래 초안 내용을 선택해서 복사해 주세요.');
    }
  };
  return (
    <Dialog
      title="보관된 초안"
      subtitle="입력한 내용은 남아 있습니다. 최신 일정과 다시 비교한 뒤 적용하세요."
      onClose={onClose}
      wide
    >
      <div className="form-body recovery-form">
        <p className="form-tip" role="alert">
          다른 사람이 먼저 수정해 저장되지 않았어요.{' '}
          {stored
            ? '초안을 이 탭에 보관했어요. 같은 탭에서 새로고침해도 다시 열 수 있어요.'
            : '브라우저 저장소를 사용할 수 없어 초안은 현재 화면에만 남아 있어요. 새로고침하거나 나가기 전에 복사해 주세요.'}
        </p>
        {stored && (
          <p className="person-adjust-note">
            {shared
              ? '최대 24시간 또는 탭을 닫을 때까지 보관합니다. 잠금·권한 해제 시에는 삭제돼요.'
              : '탭을 닫거나 로그아웃·계정 전환·권한 해제 시에는 삭제돼요.'}
          </p>
        )}
        <strong className="recovery-description">
          <FileText size={16} />
          {draft.description}
        </strong>
        <details open>
          <summary>입력한 내용</summary>
          <textarea aria-label="보관된 초안 내용" readOnly rows={7} value={text} />
        </details>
        <div className="recovery-actions">
          <button className="button small" onClick={() => void copy()}>
            <Copy size={14} />
            초안 복사
          </button>
          <span role="status">{copyNotice}</span>
        </div>
        <section className="recovery-comparison" aria-label="최신 내용과 비교">
          <strong>최신 내용과 비교</strong>
          <textarea aria-label="최신 내용" readOnly rows={6} value={latestText} />
          <p className="person-adjust-note">초안을 유지한 채 ‘최신 일정 보기’에서 업무 상세를 열어볼 수도 있어요.</p>
          {conflicts.map(({ task, latest, field, label, key }) => (
            <div className="recovery-conflict" key={key}>
              <strong>
                {task.title} · {label}
              </strong>
              <label>
                최신 {label}
                <textarea aria-label={`최신 ${label}`} readOnly value={latest[field]} rows={3} />
              </label>
              <label>
                내 초안의 {label}
                <textarea aria-label={`내 초안의 ${label}`} readOnly value={task[field]} rows={3} />
              </label>
              <label>
                합칠 {label}
                <textarea
                  aria-label={`합칠 ${label}`}
                  value={merged[key] ?? task[field]}
                  maxLength={field === 'notes' ? limits.notes : field === 'title' ? 160 : 40}
                  rows={3}
                  onChange={e => setMerged(old => ({ ...old, [key]: e.target.value }))}
                />
              </label>
            </div>
          ))}
          {conflicts.length > 0 && (
            <button
              className="button"
              disabled={saving || conflicts.some(c => c.field === 'title' && !(merged[c.key] ?? c.task.title).trim())}
              onClick={resolve}
            >
              합친 내용으로 초안 갱신
            </button>
          )}
        </section>
        {preview?.board && preview.schedule && (
          <section aria-label="초안 재적용 미리보기">
            <strong>
              {preview.unchanged ? '이 내용은 최신 일정에 이미 반영되어 있어요.' : '최신 일정에 적용할 변경'}
            </strong>
            <ScheduleChangeList
              before={current.data}
              beforeSchedule={current.schedule}
              after={preview.board}
              afterSchedule={preview.schedule}
            />
            <p className="person-adjust-note">
              위의 입력 내용과 날짜를 확인해 주세요. ‘초안 적용’을 눌러야 저장됩니다.
            </p>
          </section>
        )}
        {preview && 'error' in preview && <p className="form-error">{preview.error}</p>}
        <div className="dialog-footer">
          <button className="button danger-ghost small" disabled={saving} onClick={discard}>
            초안 버리기
          </button>
          <span className="spacer" />
          <button className="button" disabled={saving} onClick={onClose}>
            최신 일정 보기
          </button>
          {preview?.board && preview.schedule ? (
            preview.unchanged ? (
              <button className="button primary" onClick={discard}>
                확인 완료
              </button>
            ) : (
              <button
                className="button primary"
                disabled={saving}
                onClick={() =>
                  void commit(preview.board, draft.description, {
                    intent: draft.intent,
                    recoveryId: draft.id,
                    expectedRevision: current.revision,
                  })
                }
              >
                {saving ? '저장 중…' : '초안 적용'}
              </button>
            )
          ) : (
            <button className="button primary" disabled={saving} onClick={() => setReviewRevision(current.revision)}>
              최신 일정에서 다시 검토
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
