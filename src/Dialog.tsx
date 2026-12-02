import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function Dialog({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
  floating = false,
  className = '',
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  floating?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    const focusable = () =>
      Array.from(
        ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
        ) ?? [],
      );
    (ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? focusable()[0])?.focus();
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (floating) e.stopPropagation();
        close.current();
      }
      if (e.key === 'Tab' && !floating) {
        const elements = focusable();
        if (e.shiftKey && document.activeElement === elements[0]) {
          e.preventDefault();
          elements.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === elements.at(-1)) {
          e.preventDefault();
          elements[0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      previous?.focus({ preventScroll: true });
    };
  }, [floating]);
  const frame = (
    <div
      ref={ref}
      role="dialog"
      aria-modal={!floating}
      aria-labelledby={titleId}
      className={`dialog ${wide ? 'dialog-wide' : ''} ${floating ? 'person-input-panel' : ''} ${className}`}
    >
      <div className="dialog-heading">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button className="icon-button" onClick={onClose} aria-label="닫기">
          <X size={20} />
        </button>
      </div>
      {children}
    </div>
  );
  return floating ? (
    createPortal(frame, document.body)
  ) : (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {frame}
    </div>
  );
}
