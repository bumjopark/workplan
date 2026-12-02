import type { Commit } from './editing';
import { useState } from 'react';
import { limits } from './boardContract';
import { Check, Info, Plus, Trash2 } from 'lucide-react';
import { Dialog } from './Dialog';
import { colors, uid, type Board } from './types';
import { removePerson } from './teamChanges';

export function TeamForm({
  board,
  commit,
  onClose,
  saving,
}: {
  board: Board;
  commit: Commit;
  onClose: () => void;
  saving: boolean;
}) {
  const [draft, setDraft] = useState(() => structuredClone(board));
  const [removingId, setRemovingId] = useState('');
  const [replacement, setReplacement] = useState('__unassigned');
  const [error, setError] = useState('');
  const people = draft.people;
  const removing = people.find(p => p.id === removingId);
  const soloTasks = draft.tasks.filter(t => t.assigneeIds.length === 1 && t.assigneeIds.includes(removingId));
  const sharedTasks = draft.tasks.filter(t => t.assigneeIds.length > 1 && t.assigneeIds.includes(removingId));
  const leaves = draft.leaves.filter(l => l.personId === removingId);
  const reserved = draft.reservedTimes?.filter(r => r.personId === removingId) ?? [];
  const setPeople = (next: typeof people) => setDraft({ ...draft, people: next });
  const remove = () => {
    if (!removing) return;
    if (
      soloTasks.length &&
      replacement !== '__unassigned' &&
      !people.some(p => p.id === replacement && p.id !== removingId)
    ) {
      setError('업무를 넘길 담당자를 선택해 주세요.');
      return;
    }
    try {
      setDraft(removePerson(draft, removingId, replacement === '__unassigned' ? undefined : replacement));
    } catch (error) {
      setError(error instanceof Error ? error.message : '담당자 일정을 확인해 주세요.');
      return;
    }
    setRemovingId('');
    setReplacement('__unassigned');
    setError('');
  };
  return (
    <Dialog
      title="워크스페이스 담당자"
      subtitle={`${board.name}에 참여하는 담당자입니다. 변경 사항은 이 워크스페이스에만 적용됩니다.`}
      onClose={onClose}
    >
      <form
        className="form-body"
        onSubmit={async e => {
          e.preventDefault();
          if (removingId) {
            setError('담당자 제거를 적용하거나 취소한 뒤 저장해 주세요.');
            return;
          }
          if (await commit(draft, '워크스페이스 담당자 변경')) onClose();
        }}
      >
        <div className="team-edit-list">
          {people.map((p, i) => (
            <div className="team-edit-row" key={p.id}>
              <span className="avatar large" style={{ background: p.color + '20', color: p.color }}>
                {p.name.slice(-2) || '팀원'}
              </span>
              <div className="team-edit-fields">
                <input
                  aria-label={`팀원 ${i + 1} 이름`}
                  required
                  maxLength={40}
                  placeholder="담당자 이름"
                  readOnly={saving}
                  value={p.name}
                  onChange={e => setPeople(people.map(x => (x.id === p.id ? { ...x, name: e.target.value } : x)))}
                />
                <div className="color-options">
                  {colors.map(color => (
                    <button
                      type="button"
                      key={color}
                      aria-label={`${p.name} 색상 ${color}`}
                      aria-pressed={p.color === color}
                      className="color-option"
                      disabled={saving}
                      style={{ background: color }}
                      onClick={() => setPeople(people.map(x => (x.id === p.id ? { ...x, color } : x)))}
                    >
                      {p.color === color && <Check size={12} />}
                    </button>
                  ))}
                  <input
                    aria-label={`${p.name} 사용자 지정 색상`}
                    type="color"
                    disabled={saving}
                    value={p.color}
                    onChange={e => setPeople(people.map(x => (x.id === p.id ? { ...x, color: e.target.value } : x)))}
                  />
                </div>
              </div>
              <div className="member-assignment-count">
                {draft.tasks.filter(t => t.assigneeIds.includes(p.id)).length}개 업무
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={`${p.name} 삭제`}
                title="워크스페이스에서 제거"
                disabled={saving}
                onClick={() => {
                  setError('');
                  if (
                    !draft.tasks.some(t => t.assigneeIds.includes(p.id)) &&
                    !draft.leaves.some(l => l.personId === p.id) &&
                    !draft.reservedTimes?.some(r => r.personId === p.id)
                  ) {
                    setPeople(people.filter(x => x.id !== p.id));
                    if (removingId === p.id) setRemovingId('');
                    return;
                  }
                  setRemovingId(p.id);
                  setReplacement('__unassigned');
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="button dashed"
          disabled={saving || people.length >= limits.people}
          onClick={() => setPeople([...people, { id: uid(), name: '', color: colors[people.length % colors.length] }])}
        >
          <Plus size={16} />
          담당자 추가
        </button>
        {removing && (
          <div className="member-removal">
            <strong>{removing.name} 님을 이 워크스페이스에서 제거</strong>
            {soloTasks.length > 0 && (
              <label>
                업무 {soloTasks.length}개를 넘길 담당자
                <select
                  aria-label="업무를 넘길 담당자"
                  disabled={saving}
                  value={replacement}
                  onChange={e => setReplacement(e.target.value)}
                >
                  <option value="__unassigned">미배정 업무로 남기기</option>
                  {people
                    .filter(p => p.id !== removingId)
                    .map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name || '이름 없는 담당자'}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {soloTasks.length > 0 && (
              <p>다른 담당자에게 넘기거나, 일정 배정만 해제하고 업무를 목록에 남길 수 있습니다.</p>
            )}
            {sharedTasks.length > 0 && <p>공동 업무 {sharedTasks.length}개는 나머지 담당자가 계속 맡습니다.</p>}
            {reserved.length > 0 && <p>비워 두기 설정 {reserved.length}개도 삭제됩니다.</p>}
            {leaves.length > 0 && <p>이 워크스페이스의 휴가 기록 {leaves.length}개도 삭제됩니다.</p>}
            <div className="member-removal-actions">
              <button
                type="button"
                className="button small"
                disabled={saving}
                onClick={() => {
                  setRemovingId('');
                  setError('');
                }}
              >
                제거 취소
              </button>
              <button type="button" className="button small danger-ghost" disabled={saving} onClick={remove}>
                제거 적용
              </button>
            </div>
          </div>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-tip">
          <Info size={15} />
          <span>추가·제거 후 저장을 누르면 반영됩니다. 다른 워크스페이스의 담당자와 일정은 유지됩니다.</span>
        </div>
        <div className="dialog-footer">
          <button type="button" className="button" onClick={onClose} disabled={saving}>
            취소
          </button>
          <button className="button primary" disabled={saving}>
            {saving ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
