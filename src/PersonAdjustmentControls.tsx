import { AdjustmentPeople } from './AdjustmentPeople';
import { LeaveScheduleOption } from './LeaveScheduleOption';
import { CalendarClock, Check, MousePointer2, RotateCcw, Trash2, X } from 'lucide-react';
import type { PersonAdjustment } from './usePersonAdjustment';
import { shortDate } from './types';

export function PersonAdjustmentControls({
  adjust,
  saving,
  showChanges,
}: {
  adjust: PersonAdjustment;
  saving: boolean;
  showChanges: () => void;
}) {
  if (!adjust.active || !adjust.original) return null;
  const { draft, preview } = adjust;
  const people = adjust.original.board.people;
  const selected = draft.mode === 'leave' ? [draft.personId] : draft.personIds;
  const names = people
    .filter(p => selected.includes(p.id))
    .map(p => p.name)
    .join(', ');
  const noun = draft.mode === 'leave' ? '휴가' : '비워 두기';
  const existing = (
    draft.mode === 'leave' ? adjust.original.board.leaves : (adjust.original.board.reservedTimes ?? [])
  ).filter(r => selected.includes(r.personId));
  const instruction =
    draft.mode !== 'shift'
      ? '날짜 헤더에서 시작 날짜부터 끝 날짜까지 드래그하세요.'
      : draft.phase === 'idle'
        ? '어느 날짜 이후의 일정을 미룰지 기준 날짜를 클릭하세요.'
        : draft.phase === 'aiming'
          ? '오른쪽으로 마우스를 옮겨 결과를 보고, 목표 날짜를 클릭하세요.'
          : '이동할 날짜를 골랐어요. 확정하면 저장됩니다.';
  const summary =
    draft.mode !== 'shift'
      ? `${shortDate(draft.start)} → ${shortDate(draft.end)} · ${noun} ${draft.deleting ? '해제' : draft.editingId ? '수정' : ''}`
      : selected.length <= 1
        ? `${shortDate(draft.start)}부터 · ${preview?.days ?? 0}업무일 뒤로`
        : `${shortDate(draft.start)} → ${shortDate(draft.end)} 기준으로 미루기`;
  return (
    <>
      <section
        data-mode={draft.mode}
        data-phase={draft.phase}
        className="person-adjust-toolbar"
        aria-label="타임라인에서 담당자 일정 조정"
        aria-hidden={adjust.direct || undefined}
        inert={adjust.direct}
      >
        <CalendarClock size={16} />
        {draft.mode === 'leave' ? (
          <select
            aria-label="타임라인 조정 담당자"
            value={draft.personId}
            disabled={saving}
            onChange={e => adjust.changePerson(e.target.value)}
          >
            {!people.length && <option value="">담당자를 먼저 추가하세요</option>}
            {people.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <AdjustmentPeople
            people={people}
            selected={draft.personIds}
            disabled={saving}
            onChange={adjust.changePeople}
          />
        )}
        {draft.mode !== 'leave' && (
          <div className="task-create-mode" role="group" aria-label="타임라인 조정 방식">
            <button
              type="button"
              aria-pressed={draft.mode === 'reserve'}
              disabled={saving}
              onClick={() => adjust.changeMode('reserve')}
            >
              비워 두기
            </button>
            <button
              type="button"
              aria-pressed={draft.mode === 'shift'}
              disabled={saving}
              onClick={() => adjust.changeMode('shift')}
            >
              전체 미루기
            </button>
          </div>
        )}
        {draft.mode !== 'shift' && existing.length > 0 && (
          <select
            aria-label={draft.mode === 'leave' ? '기존 휴가 선택' : '비워 둔 구간 선택'}
            value={draft.editingId}
            disabled={saving}
            onChange={e => adjust.selectExisting(e.target.value)}
          >
            <option value="">새 구간 선택</option>
            {existing.map(r => (
              <option key={r.id} value={r.id}>
                {selected.length > 1 ? `${people.find(p => p.id === r.personId)?.name} · ` : ''}
                {shortDate(r.start)}~{shortDate(r.end)} · {r.label}
              </option>
            ))}
          </select>
        )}
        {draft.editingId && (
          <button
            type="button"
            className="button small"
            disabled={saving || draft.deleting}
            onClick={adjust.removeExisting}
          >
            <Trash2 size={13} />
            구간 해제
          </button>
        )}
        {draft.mode === 'leave' && (
          <input
            className="leave-adjust-label"
            aria-label="드래그 휴가 이름"
            maxLength={80}
            value={draft.label}
            disabled={saving}
            placeholder="연차"
            onChange={e => adjust.changeLabel(e.target.value)}
          />
        )}
        {draft.mode === 'leave' && (
          <LeaveScheduleOption
            compact
            checked={draft.reschedule}
            disabled={saving}
            onChange={adjust.changeReschedule}
          />
        )}
        <span className="person-adjust-short-help">{instruction}</span>
        <button type="button" className="button small" disabled={saving} onClick={() => adjust.setDirect(true)}>
          날짜로 입력
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="담당자 조정 종료"
          disabled={saving}
          onClick={adjust.close}
        >
          <X size={16} />
        </button>
      </section>
      {!adjust.direct && (
        <div
          data-phase={draft.phase}
          className={`person-adjust-guide ${preview?.error ? 'has-error' : ''}`}
          role={preview?.error ? 'alert' : 'status'}
        >
          <MousePointer2 size={17} />
          <div>
            <strong>
              {names || '담당자를 선택해 주세요'}
              {draft.start && draft.end ? ` · ${summary}` : ''}
            </strong>
            <span>{preview?.error || (draft.phase === 'review' ? `아직 저장되지 않았어요.` : instruction)}</span>
            {draft.phase === 'review' && preview && !preview.error && (
              <button
                type="button"
                className="changes-trigger"
                aria-label={`변경되는 업무 ${preview.changedIds.size}개 보기`}
                onClick={showChanges}
              >
                변경되는 업무 {preview.changedIds.size}개 <span>보기</span>
              </button>
            )}
            {draft.mode === 'shift' && draft.start && (
              <small>기준일 전 작업은 유지 · 휴무·일정 조정 휴가·비워 둔 날짜는 건너뜀</small>
            )}
            {draft.mode === 'shift' &&
              selected.length > 1 &&
              preview &&
              'daysByPerson' in preview &&
              preview.daysByPerson && (
                <small>
                  {people
                    .filter(p => selected.includes(p.id))
                    .map(
                      p =>
                        `${p.name} ${preview.daysByPerson![p.id] ? `${preview.daysByPerson![p.id]}업무일 뒤로` : '이동할 배정 없음'}`,
                    )
                    .join(' · ')}
                </small>
              )}
            {draft.mode === 'leave' && !draft.reschedule && <small>휴가만 표시 · 배정된 일정 유지</small>}
          </div>
          {draft.phase !== 'idle' && (
            <button type="button" className="button small" disabled={saving} onClick={adjust.reset}>
              <RotateCcw size={13} />
              다시 선택
            </button>
          )}
          <button type="button" className="button small" disabled={saving} onClick={adjust.close}>
            취소
          </button>
          {draft.phase === 'review' && (
            <button
              type="button"
              className="button primary"
              aria-label={
                draft.mode !== 'shift' ? (draft.deleting ? `${noun} 해제 확정` : `${noun} 확정`) : '전체 미루기 확정'
              }
              disabled={saving || !preview || Boolean(preview.error)}
              onClick={() => void adjust.confirm()}
            >
              <Check size={15} />
              {saving ? '저장 중…' : '확정'}
            </button>
          )}
        </div>
      )}
    </>
  );
}
