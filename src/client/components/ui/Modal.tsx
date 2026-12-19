import React, { useEffect, useId } from 'react';
import { X } from 'lucide-react';

export type ModalSize = 'sm' | 'md' | 'lg';

export interface ModalProps {
  open: boolean;
  onClose?: () => void;
  title?: string;
  subtitle?: string;
  dismissible?: boolean;
  size?: ModalSize;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  dismissible = true,
  size = 'md',
  footer,
  children,
}: ModalProps): React.ReactElement | null {
  const titleId = useId();

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dismissible && onClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, dismissible, onClose]);

  if (!open) return null;

  return (
    <div
      className="og-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && dismissible && onClose) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={`og-modal-panel og-modal-panel--${size}`}
      >
        <div className="og-modal-grabber" aria-hidden="true" />

        {title || (dismissible && onClose) ? (
          <div className="og-modal-header">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
              {title ? (
                <h2
                  id={titleId}
                  className="og-heading"
                  style={{ fontSize: '24px', overflowWrap: 'anywhere' }}
                >
                  {title}
                </h2>
              ) : null}
              {subtitle ? (
                <p style={{ fontSize: '14px', color: 'var(--text-secondary)', maxWidth: '65ch' }}>
                  {subtitle}
                </p>
              ) : null}
            </div>
            {dismissible && onClose ? (
              <button
                type="button"
                className="og-icon-btn"
                onClick={onClose}
                aria-label="Close"
              >
                <X size={16} strokeWidth={1.75} />
              </button>
            ) : null}
          </div>
        ) : null}

        <div>{children}</div>

        {footer ? (
          <div
            style={{
              marginTop: '24px',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '10px',
              flexWrap: 'wrap',
            }}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
