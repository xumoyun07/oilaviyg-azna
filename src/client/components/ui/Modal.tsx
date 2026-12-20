import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n/use-i18n';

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

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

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
  const { t } = useI18n();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);

  onCloseRef.current = onClose;
  dismissibleRef.current = dismissible;

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;

    const triggerEl =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      const firstFocusable = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? panel).focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dismissibleRef.current && onCloseRef.current) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key === 'Tab' && panelRef.current) {
        const container = panelRef.current;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );

        if (focusables.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }

        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      if (
        triggerEl &&
        triggerEl.isConnected &&
        triggerEl !== document.body &&
        typeof triggerEl.focus === 'function'
      ) {
        triggerEl.focus();
      }
    };
  }, [open]);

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
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={`og-modal-panel og-modal-panel--${size}`}
      >
        <div className="og-modal-grabber" aria-hidden="true" />

        {title || (dismissible && onClose) ? (
          <div className="og-modal-header">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
              {title ? (
                <h2
                  id={titleId}
                  className="og-modal-title"
                  style={{ overflowWrap: 'anywhere' }}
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
                aria-label={t('app.close')}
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
