import { useState, type ReactNode } from 'react';

// Older WBS and effort documents stay readable for the owner. The list loads only when opened,
// so the schedule views never request documents on their own.
export function LegacyDocuments({
  label,
  detail,
  children,
  busy,
  busyLabel = '저장 전 변경 있음 · 저장하거나 취소한 뒤 접어 주세요.',
  className = 'legacy-documents',
}: {
  label: string;
  detail: string;
  children: ReactNode;
  busy: boolean;
  className?: string;
  busyLabel?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  return (
    <details
      className={className}
      onToggle={event => {
        if (event.currentTarget.open) setLoaded(true);
      }}
    >
      <summary
        onClick={event => {
          if (busy) event.preventDefault();
        }}
      >
        {label}
        <small>{busy ? busyLabel : detail}</small>
      </summary>
      {loaded && children}
    </details>
  );
}
