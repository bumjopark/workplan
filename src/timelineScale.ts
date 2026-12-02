import { addDays, day } from './types';

export const timelineZooms = [42, 26, 60, 12, 4, 2];
export function timelineScale(zoom: number) {
  if (zoom === 12) return { unit: 'week', months: 12, step: 1 } as const;
  if (zoom === 4) return { unit: 'month', months: 24, step: 1 } as const;
  if (zoom === 2) return { unit: 'quarter', months: 36, step: 3 } as const;
  return { unit: 'day', months: 9, step: 1 } as const;
}
export type TimelineHeading = { key: string; label: string; start: string; end: string; count: number };
export function timelineHeadings(days: string[], zoom: number) {
  const { unit } = timelineScale(zoom);
  const group = (kind: 'year' | 'month' | 'week' | 'quarter') => {
    const result: TimelineHeading[] = [];
    for (const date of days) {
      const d = day(date),
        year = d.getFullYear(),
        month = d.getMonth() + 1;
      const quarter = Math.ceil(month / 3);
      const key =
        kind === 'year'
          ? date.slice(0, 4)
          : kind === 'month'
            ? date.slice(0, 7)
            : kind === 'quarter'
              ? `${year}-Q${quarter}`
              : addDays(date, -((d.getDay() + 6) % 7));
      const previous = result.at(-1);
      if (previous?.key === key) {
        previous.count++;
        previous.end = date;
      } else
        result.push({
          key,
          start: date,
          end: date,
          count: 1,
          label:
            kind === 'year'
              ? `${year}년`
              : kind === 'month'
                ? `${year}년 ${month}월`
                : kind === 'quarter'
                  ? `${year}년 ${quarter}분기`
                  : `${month}/${d.getDate()}`,
        });
    }
    return result;
  };
  return {
    top: group(unit === 'day' || unit === 'week' ? 'month' : 'year'),
    bottom: unit === 'day' ? [] : group(unit),
  };
}
