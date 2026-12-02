import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import './hierarchy.css';

export function HierarchyNotice({
  text,
  warning = false,
  targetId,
  container,
}: {
  text: string;
  warning?: boolean;
  targetId?: string;
  container?: RefObject<HTMLDivElement | null>;
}) {
  const [position, setPosition] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!targetId || !container) return;
    const update = () => {
      const row = [...(container.current?.querySelectorAll<HTMLElement>('.task-row') ?? [])].find(
        row => row.dataset.taskId === targetId,
      );
      const rect = row?.querySelector('.task-info')?.getBoundingClientRect();
      if (!rect) {
        setPosition(null);
        return;
      }
      const height = bubbleRef.current?.offsetHeight ?? 160;
      const below = rect.top < height + 22;
      setPosition({
        left: Math.max(12, Math.min(rect.left + 50, innerWidth - 352)),
        top: below ? Math.min(rect.bottom + 10, innerHeight - height - 12) : rect.top - 10,
        below,
      });
    };
    update();
    // The first update mounts the portal; then position using its actual wrapped height.
    const frame = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [targetId, container, text]);
  const bubble = (
    <div
      ref={bubbleRef}
      role="note"
      className={`hierarchy-notice${warning ? ' hierarchy-warning' : ''}${targetId ? ' hierarchy-floating' : ''}${position?.below ? ' hierarchy-below' : ''}`}
      style={targetId && position ? { left: position.left, top: position.top } : undefined}
    >
      {text}
    </div>
  );
  return targetId ? position && createPortal(bubble, document.body) : bubble;
}
