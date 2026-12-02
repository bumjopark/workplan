import holidays from '../shared/korean_holidays.json' with { type: 'json' };
import type { Board } from './types';

type Holiday = Board['holidays'][number];

export const koreanHolidays: Holiday[] = holidays;
const firstYear = holidays[0].date.slice(0, 4);
const lastYear = holidays[holidays.length - 1].date.slice(0, 4);
export const koreanHolidayYearRange = firstYear === lastYear ? firstYear : `${firstYear}–${lastYear}`;

// A date already registered by the team wins, including its custom label.
export function mergeKoreanHolidays(current: Holiday[]): Holiday[] {
  const dates = new Set(current.map(holiday => holiday.date));
  return [...current, ...koreanHolidays.filter(holiday => !dates.has(holiday.date))].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}
