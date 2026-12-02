import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { today } from './types';
import { limits } from './boardContract';
import { timelineZooms } from './timelineScale';
export type ViewPosition = { left: number; top: number };
type View = {
  infoWidth: number | null;
  view: 'timeline' | 'people';
  personFilter: string;
  zoom: number;
  rangeStart: string;
  collapsed: string[];
  position: ViewPosition;
  barColor: 'person' | 'status';
  workloadUnit: 'daily' | 'monthly';
};
const key = (workspace: string) => `moa:view:1:${workspace}`;
const defaults = (): View => ({
  infoWidth: null,
  view: 'timeline',
  personFilter: 'all',
  zoom: 42,
  rangeStart: today().slice(0, 7) + '-01',
  collapsed: [],
  position: { left: 0, top: 0 },
  barColor: 'person',
  workloadUnit: 'daily',
});
function readView(workspace: string): View {
  const fallback = defaults();
  if (workspace === 'demo') return fallback;
  try {
    const value = JSON.parse(localStorage.getItem(key(workspace)) || 'null');
    if (!value || typeof value !== 'object') return fallback;
    const coordinate = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(v, 2_000_000)) : 0;
    return {
      infoWidth:
        typeof value.infoWidth === 'number' && Number.isFinite(value.infoWidth)
          ? Math.round(Math.max(180, Math.min(960, value.infoWidth)))
          : null,
      view: value.view === 'people' ? 'people' : 'timeline',
      personFilter: typeof value.personFilter === 'string' ? value.personFilter.slice(0, 100) : 'all',
      zoom: timelineZooms.includes(value.zoom) ? value.zoom : 42,
      rangeStart:
        typeof value.rangeStart === 'string' && /^(20\d\d|2100)-(0[1-9]|1[0-2])-01$/.test(value.rangeStart)
          ? value.rangeStart
          : fallback.rangeStart,
      collapsed: Array.isArray(value.collapsed)
        ? value.collapsed
            .filter((id: unknown) => typeof id === 'string' && id.length <= 105)
            .slice(0, limits.tasks + limits.categories + limits.people + 1)
        : [],
      position: { left: coordinate(value.position?.left), top: coordinate(value.position?.top) },
      barColor: value.barColor === 'status' ? 'status' : 'person',
      workloadUnit: value.workloadUnit === 'monthly' ? 'monthly' : 'daily',
    };
  } catch {
    return fallback;
  }
}
export function useViewPreferences(workspace: string) {
  const activeWorkspace = useRef(workspace);
  activeWorkspace.current = workspace;
  const initial = useMemo(() => readView(workspace), [workspace]);
  const [stored, setStored] = useState({ workspace, value: initial });
  const value = stored.workspace === workspace ? stored.value : initial;
  const records = useRef(new Map<string, View>()),
    timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const persist = (id: string) => {
    if (id === 'demo') return;
    const next = records.current.get(id);
    if (next)
      try {
        localStorage.setItem(key(id), JSON.stringify(next));
      } catch {
        /* Viewing remains available when storage is unavailable. */
      }
  };
  useEffect(() => {
    records.current.set(workspace, {
      ...value,
      position: records.current.get(workspace)?.position ?? initial.position,
    });
    persist(workspace);
  }, [workspace, value, initial]);
  useEffect(() => {
    const flush = () => {
      // A navigation can occur before the browser dispatches the last scroll event.
      const element = document.querySelector<HTMLElement>('.timeline:not(.person-adjusting)');
      const current = records.current.get(activeWorkspace.current);
      if (element?.clientWidth && current)
        records.current.set(activeWorkspace.current, {
          ...current,
          position: { left: element.scrollLeft, top: element.scrollTop },
        });
      for (const id of records.current.keys()) persist(id);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      for (const timer of timers.current.values()) clearTimeout(timer);
      flush();
    };
  }, []);
  const set = <K extends keyof View>(field: K, next: SetStateAction<View[K]>) =>
    setStored(previous => {
      const base = previous.workspace === workspace ? previous.value : initial;
      return {
        workspace,
        value: { ...base, [field]: typeof next === 'function' ? (next as (v: View[K]) => View[K])(base[field]) : next },
      };
    });
  const collapsed = useMemo(() => new Set(value.collapsed), [value.collapsed]);
  const setCollapsed = (next: SetStateAction<Set<string>>) =>
    set('collapsed', old => [...(typeof next === 'function' ? next(new Set(old)) : next)]);
  const recordPosition = useCallback(
    (position: ViewPosition) => {
      const entry = records.current.get(workspace);
      if (!entry) return;
      records.current.set(workspace, { ...entry, position });
      clearTimeout(timers.current.get(workspace));
      timers.current.set(
        workspace,
        setTimeout(() => persist(workspace), 180),
      );
    },
    [workspace],
  );
  return {
    ...value,
    collapsed,
    initialPosition: initial.position,
    recordPosition,
    setCollapsed,
    setInfoWidth: (v: number | null) => set('infoWidth', v),
    setView: (v: SetStateAction<View['view']>) => set('view', v),
    setPersonFilter: (v: SetStateAction<string>) => set('personFilter', v),
    setZoom: (v: SetStateAction<number>) => set('zoom', v),
    setRangeStart: (v: SetStateAction<string>) => set('rangeStart', v),
    setWorkloadUnit: (v: View['workloadUnit']) => set('workloadUnit', v),
    setBarColor: (v: SetStateAction<View['barColor']>) => set('barColor', v),
  };
}
