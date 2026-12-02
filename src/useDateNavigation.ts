import { useState, type FocusEvent, type KeyboardEvent, type RefObject } from 'react';

type Row = 'days' | 'vacations';
type Options = {
  days: string[];
  holidays: Map<string, string>;
  currentDate: string;
  container: RefObject<HTMLDivElement | null>;
};

export function useDateNavigation({ days, holidays, currentDate, container }: Options) {
  const [selected, setSelected] = useState({ days: currentDate, vacations: currentDate });
  const rows = { days, vacations: days.filter(date => !holidays.has(date)) };
  const activeDate = (row: Row) => {
    const available = rows[row];
    return available.includes(selected[row])
      ? selected[row]
      : (available.find(date => date >= selected[row]) ?? available.at(-1));
  };
  const active = { days: activeDate('days'), vacations: activeDate('vacations') };
  const reveal = (button: HTMLButtonElement) => {
    const element = container.current;
    if (!element) return;
    const viewport = element.getBoundingClientRect(),
      box = button.getBoundingClientRect();
    const left = viewport.left + (element.querySelector('.task-header')?.getBoundingClientRect().width ?? 0);
    if (box.left < left) element.scrollLeft += box.left - left;
    else if (box.right > viewport.right) element.scrollLeft += box.right - viewport.right;
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, row: Row, date: string) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const available = rows[row],
      index = available.indexOf(date);
    let targetRow = row,
      target: string | undefined;
    if (event.key === 'ArrowLeft') target = available[Math.max(0, index - 1)];
    else if (event.key === 'ArrowRight') target = available[Math.min(available.length - 1, index + 1)];
    else if (event.key === 'Home') target = available[0];
    else if (event.key === 'End') target = available.at(-1);
    else if ((event.key === 'ArrowDown' && row === 'days') || (event.key === 'ArrowUp' && row === 'vacations')) {
      targetRow = row === 'days' ? 'vacations' : 'days';
      const other = rows[targetRow];
      target = other.find(value => value >= date) ?? other.at(-1);
    } else return;
    event.preventDefault();
    event.stopPropagation();
    if (target)
      container.current
        ?.querySelector<HTMLButtonElement>(
          `[data-calendar-row="${targetRow}"] button[data-date="${target}"]:not(:disabled)`,
        )
        ?.focus({ preventScroll: true });
  };
  return {
    button: (row: Row, date: string) => ({
      tabIndex: date === active[row] ? 0 : -1,
      onFocus: (event: FocusEvent<HTMLButtonElement>) => {
        setSelected(previous => ({ ...previous, [row]: date }));
        if (event.currentTarget.matches(':focus-visible')) reveal(event.currentTarget);
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => keyDown(event, row, date),
    }),
    skipToTasks: () => {
      const element = container.current;
      const target =
        element?.querySelector<HTMLElement>('.task-details-button') ??
        element?.querySelector<HTMLElement>('.group-toggle, .sheet-add-row button');
      target?.scrollIntoView({ block: 'center', inline: 'nearest' });
      target?.focus({ preventScroll: true });
    },
  };
}
