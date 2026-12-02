import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, Upload } from 'lucide-react';
import { Dialog } from './Dialog';
import { limits } from './boardContract';
import { koreanHolidayYearRange, mergeKoreanHolidays } from './koreanHolidays';
import { today, uid, type Board } from './types';

type Props = {
  board: Board;
  commit: (data: Board, description: string, options?: { restore?: boolean }) => Promise<boolean>;
  onClose: () => void;
  saving: boolean;
};

export function SettingsForm({ board, commit, onClose, saving }: Props) {
  const [draft, setDraft] = useState(() => structuredClone(board));
  const [holidayKeys, setHolidayKeys] = useState(() => board.holidays.map(() => uid()));
  const [error, setError] = useState('');
  useEffect(() => {
    if (Object.is(draft.hoursPerMonth, board.hoursPerMonth)) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [draft.hoursPerMonth, board.hoursPerMonth]);
  const restoreVersion = useRef(0);
  const missingKoreanHolidays = mergeKoreanHolidays(draft.holidays).length - draft.holidays.length;
  const move = (index: number, offset: number) => {
    const categories = [...draft.categories];
    [categories[index], categories[index + offset]] = [categories[index + offset], categories[index]];
    setDraft({ ...draft, categories });
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (await commit(draft, '프로젝트 설정 변경')) onClose();
  };
  const restore = async (input: HTMLInputElement) => {
    const version = ++restoreVersion.current;
    const file = input.files?.[0];
    if (!file || saving) return;
    try {
      if (file.size > 2_000_000) throw new Error();
      const contents = await file.text();
      // A closed settings panel or a newer file selection cancels this read.
      if (!input.isConnected || version !== restoreVersion.current) return;
      const data = JSON.parse(contents);
      if (!data || !Array.isArray(data.tasks) || !Array.isArray(data.people)) throw new Error();
      if (confirm('현재 일정을 백업 파일의 내용으로 교체할까요?')) {
        if (await commit(data, '백업 파일 복원', { restore: true })) onClose();
      }
    } catch {
      if (input.isConnected && version === restoreVersion.current) setError('올바른 JSON 백업 파일을 선택해 주세요.');
    } finally {
      if (version === restoreVersion.current) input.value = '';
    }
  };
  const reset = async () => {
    if (!confirm('모든 업무와 휴가·비워 두기를 지우고 새로 시작할까요? 팀원과 카테고리는 유지됩니다.')) return;
    if (
      await commit(
        { ...board, tasks: [], leaves: [], ...(board.reservedTimes ? { reservedTimes: [] } : {}), isExample: false },
        '업무 및 휴가 초기화',
      )
    )
      onClose();
  };
  return (
    <Dialog title="프로젝트 설정" subtitle="프로젝트, 카테고리, 팀 전체의 쉬는 날을 관리하세요." onClose={onClose} wide>
      <form className="form-body" onSubmit={save}>
        <div className="form-grid">
          <label>
            프로젝트 이름
            <input
              data-autofocus
              required
              maxLength={80}
              readOnly={saving}
              value={draft.name}
              onChange={e => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            프로젝트 시작일
            <input
              required
              type="date"
              min="2000-01-01"
              max="2100-12-31"
              readOnly={saving}
              value={draft.startDate}
              onChange={e => setDraft({ ...draft, startDate: e.target.value })}
            />
          </label>
          <label>
            월 환산 시간 (1 M/M)
            <input
              type="number"
              min={1}
              max={1000}
              step={1}
              required
              readOnly={saving}
              value={Number.isNaN(draft.hoursPerMonth) ? '' : (draft.hoursPerMonth ?? 160)}
              onChange={e =>
                setDraft({ ...draft, hoursPerMonth: e.target.value === '' ? NaN : Number(e.target.value) })
              }
            />
          </label>
        </div>
        <div className="settings-section">
          <h3>
            카테고리 <span>{draft.categories.length}</span>
          </h3>
          <p>표시 순서입니다. 담당자의 작업 순서는 배정 창에서 설정합니다.</p>
          <div className="category-edit-list">
            {draft.categories.map((category, index) => (
              <div className="category-edit" key={category.id}>
                <input
                  required
                  aria-label={`카테고리 ${index + 1}`}
                  maxLength={80}
                  readOnly={saving}
                  value={category.name}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      categories: draft.categories.map(c =>
                        c.id === category.id ? { ...c, name: e.target.value } : c,
                      ),
                    })
                  }
                />
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`${category.name} 위로`}
                  disabled={saving || index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`${category.name} 아래로`}
                  disabled={saving || index === draft.categories.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`${category.name} 삭제`}
                  disabled={saving}
                  onClick={() => {
                    if (draft.tasks.some(t => t.categoryId === category.id)) {
                      setError('업무가 있는 카테고리는 비운 뒤 삭제할 수 있습니다.');
                      return;
                    }
                    setDraft({ ...draft, categories: draft.categories.filter(c => c.id !== category.id) });
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="button small"
            disabled={saving}
            onClick={() => setDraft({ ...draft, categories: [...draft.categories, { id: uid(), name: '' }] })}
          >
            <Plus size={14} />
            카테고리 추가
          </button>
        </div>
        <div className="settings-section">
          <h3>공통 휴무일</h3>
          <p>
            공통 휴무일은 모든 담당자 일정에 반영됩니다. 한국 공휴일 자료는 {koreanHolidayYearRange}년까지 제공하며,
            이후 연도는 공식 발표 뒤 업데이트합니다.
          </p>
          <button
            type="button"
            className="button small"
            disabled={saving || !missingKoreanHolidays}
            onClick={() => {
              const merged = mergeKoreanHolidays(draft.holidays);
              if (merged.length > limits.holidays) {
                setError(`휴무일은 ${limits.holidays}개까지 등록할 수 있어요.`);
                return;
              }
              const keys = new Map(draft.holidays.map((holiday, index) => [holiday.date, holidayKeys[index]]));
              setHolidayKeys(merged.map(holiday => keys.get(holiday.date) ?? uid()));
              setDraft({ ...draft, holidays: merged });
              setError('');
            }}
          >
            한국 공휴일 {koreanHolidayYearRange} 적용
            {missingKoreanHolidays ? ` · ${missingKoreanHolidays}개 추가` : ' 완료'}
          </button>
          <p>등록된 휴무일 {draft.holidays.length}개를 아래에서 직접 수정할 수 있습니다.</p>
          <div className="holiday-edit-list">
            {draft.holidays.map((holiday, index) => (
              <div className="holiday-edit" key={holidayKeys[index]}>
                <input
                  required
                  aria-label={`휴무일 ${index + 1} 날짜`}
                  type="date"
                  min="2000-01-01"
                  max="2100-12-31"
                  readOnly={saving}
                  value={holiday.date}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      holidays: draft.holidays.map((h, i) => (i === index ? { ...h, date: e.target.value } : h)),
                    })
                  }
                />
                <input
                  required
                  aria-label={`휴무일 ${index + 1} 이름`}
                  maxLength={80}
                  readOnly={saving}
                  value={holiday.name}
                  placeholder="휴무일 이름"
                  onChange={e =>
                    setDraft({
                      ...draft,
                      holidays: draft.holidays.map((h, i) => (i === index ? { ...h, name: e.target.value } : h)),
                    })
                  }
                />
                <button
                  className="icon-button"
                  type="button"
                  aria-label="휴무일 삭제"
                  disabled={saving}
                  onClick={() => {
                    setHolidayKeys(keys => keys.filter((_, i) => i !== index));
                    setDraft({ ...draft, holidays: draft.holidays.filter((_, i) => i !== index) });
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="button small"
            disabled={saving}
            onClick={() => {
              if (draft.holidays.length >= limits.holidays) {
                setError(`휴무일은 ${limits.holidays}개까지 등록할 수 있어요.`);
                return;
              }
              setHolidayKeys(keys => [...keys, uid()]);
              setDraft({ ...draft, holidays: [...draft.holidays, { date: today(), name: '' }] });
            }}
          >
            <Plus size={14} />
            휴무일 추가
          </button>
        </div>
        <div className="settings-section">
          <h3>데이터 관리</h3>
          <p>일정 JSON 백업을 불러올 수 있습니다. WBS·공수 문서는 바뀌지 않습니다.</p>
          <div className="data-actions">
            <label className="button small file-button">
              <Upload size={14} />
              백업 불러오기
              <input
                type="file"
                disabled={saving}
                accept="application/json,.json"
                onChange={e => void restore(e.currentTarget)}
              />
            </label>
            <button type="button" className="button small danger-ghost" disabled={saving} onClick={() => void reset()}>
              업무 비우고 시작
            </button>
          </div>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-footer">
          <button type="button" className="button" onClick={onClose} disabled={saving}>
            취소
          </button>
          <button className="button primary" disabled={saving}>
            {saving ? '저장 중…' : '설정 저장'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
