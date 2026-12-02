import { useState } from 'react';
import { formatWorkload, sumWorkload, type WorkloadRow, type WorkloadUnit } from './workloadView';

export function WorkloadTable({
  rows,
  columns,
  unit,
  tasks,
}: {
  rows: WorkloadRow[];
  columns: string[];
  unit: WorkloadUnit;
  tasks: boolean;
}) {
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const byId = new Map(rows.map(row => [row.id, row]));
  const visible = (row: WorkloadRow) => {
    let parent = row.parentId;
    while (parent) {
      if (collapsed.has(parent)) return false;
      parent = byId.get(parent)?.parentId;
    }
    return true;
  };
  return (
    <div
      className="document-table-scroll"
      tabIndex={0}
      role="region"
      aria-label={`${tasks ? '업무별' : '사람별'} 인력·공수 표 스크롤`}
    >
      <table className="document-table workload-grid workload-values">
        <caption className="visually-hidden">
          {tasks ? '업무별' : '사람별'} {unit === 'monthly' ? '월별 M/M' : '일별 시간'}
        </caption>
        <thead>
          <tr>
            <th scope="col">{tasks ? '번호 · 업무명' : '담당자'}</th>
            {columns.map(column => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
            <th scope="col">확인된 합계</th>
            <th scope="col">미정 칸</th>
          </tr>
        </thead>
        <tbody>
          {rows.filter(visible).map(row => {
            const total = sumWorkload(row.cells);
            return (
              <tr key={row.id} data-workload-id={row.id} className={row.summary ? 'workload-summary' : undefined}>
                <th scope="row" style={{ paddingInlineStart: `${12 + ((row.depth ?? 1) - 1) * 18}px` }}>
                  {row.summary && (
                    <button
                      aria-label={`${row.name} ${collapsed.has(row.id) ? '펼치기' : '접기'}`}
                      aria-expanded={!collapsed.has(row.id)}
                      onClick={() =>
                        setCollapsed(old => {
                          const next = new Set(old);
                          if (next.has(row.id)) next.delete(row.id);
                          else next.add(row.id);
                          return next;
                        })
                      }
                    >
                      {collapsed.has(row.id) ? '▸' : '▾'}
                    </button>
                  )}
                  {row.number && <small>{row.number} </small>}
                  {row.name}
                </th>
                {row.cells.map((cell, i) => (
                  <td key={columns[i]} data-column={columns[i]} className={cell.unknown ? 'load-unknown' : undefined}>
                    {cell.unknown && !row.summary ? '미정' : formatWorkload(cell.known, unit)}
                    {cell.unknown > 0 && !row.summary && <small>확인된 {formatWorkload(cell.known, unit)}</small>}
                    {cell.unknown > 0 && row.summary && <small>미정 {cell.unknown}칸</small>}
                  </td>
                ))}
                <td className="document-total">{formatWorkload(total.known, unit)}</td>
                <td>{total.unknown}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
