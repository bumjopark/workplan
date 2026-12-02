import type { Person } from './types';

export function AdjustmentPeople({
  people,
  selected,
  disabled,
  onChange,
}: {
  people: Person[];
  selected: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset className="adjustment-people" disabled={disabled} aria-label="조정할 담당자">
      <legend>
        담당자 <span>여러 명 선택</span>
      </legend>
      <div className="adjustment-people-options">
        {people.map(person => (
          <label key={person.id}>
            <input
              type="checkbox"
              aria-label={`${person.name} 일정 조정`}
              checked={selected.includes(person.id)}
              onChange={event =>
                onChange(event.target.checked ? [...selected, person.id] : selected.filter(id => id !== person.id))
              }
            />
            <span className="person-dot" style={{ background: person.color }} />
            {person.name}
          </label>
        ))}
      </div>
      {!people.length && <span>담당자를 먼저 추가하세요.</span>}
    </fieldset>
  );
}
