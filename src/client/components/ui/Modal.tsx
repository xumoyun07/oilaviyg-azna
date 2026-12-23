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

interface SheetDragState {
  pointerId: number;
  startY: number;
  startTime: number;
  lastY: number;
  lastTime: number;
  velocityY: number;
  panelHeight: number;
  isDragging: boolean;
}

const SHEET_DRAG_HYSTERESIS_PX = 8;
const SHEET_DISMISS_DISTANCE_PX = 96;
const SHEET_DISMISS_RATIO = 0.32;
const SHEET_DISMISS_VELOCITY_PX_PER_MS = 0.45;

function isMobileSheetViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(max-width: 768px)').matches;
  } catch {
    return false;
  }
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
  const { t } = useI18n();
  const titleId = useId();
  const subtitleId = useId();
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<SheetDragState | null>(null);
  const onCloseRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);

  onCloseRef.current = onClose;
  dismissibleRef.current = dismissible;

  const resetSheetInlineStyles = () => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (panel) {
      delete panel.dataset.sheetDragging;
      panel.style.transform = '';
    }
    if (backdrop) {
      backdrop.style.opacity = '';
    }
  };

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;

    dragRef.current = null;
    resetSheetInlineStyles();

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

    const handleWindowBlur = () => {
      dragRef.current = null;
      resetSheetInlineStyles();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      dragRef.current = null;
      resetSheetInlineStyles();
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', handleWindowBlur);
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

  const handleSheetPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dismissible || !onClose || !isMobileSheetViewport()) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [role="tab"]')) {
      return;
    }
    const panel = panelRef.current;
    if (!panel || !Number.isFinite(event.clientY)) return;

    const now = performance.now();
    dragRef.current = {
      pointerId: event.pointerId ?? 0,
      startY: event.clientY,
      startTime: now,
      lastY: event.clientY,
      lastTime: now,
      velocityY: 0,
      panelHeight: Math.max(240, panel.getBoundingClientRect().height || 420),
      isDragging: false,
    };

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic environments without pointer capture
    }
  };

  const handleSheetPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const panel = panelRef.current;
    if (!drag || !panel || drag.pointerId !== (event.pointerId ?? 0)) return;
    if (!Number.isFinite(event.clientY)) return;

    const rawDelta = event.clientY - drag.startY;
    if (!drag.isDragging) {
      if (Math.abs(rawDelta) < SHEET_DRAG_HYSTERESIS_PX) return;
      drag.isDragging = true;
      panel.dataset.sheetDragging = 'true';
    }

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const dy = event.clientY - drag.lastY;
    if (Math.abs(dy) > 0) {
      drag.velocityY = dy / dt;
    }
    drag.lastY = event.clientY;
    drag.lastTime = now;

    // 1:1 downward tracking; Apple progressive rubber-band upward resistance
    const translateY =
      rawDelta >= 0
        ? rawDelta
        : -(
            (Math.abs(rawDelta) * drag.panelHeight * 0.55) /
            (drag.panelHeight + 0.55 * Math.abs(rawDelta))
          ) * 0.35;

    panel.style.transform = `translate3d(0, ${translateY.toFixed(1)}px, 0)`;

    const backdrop = backdropRef.current;
    if (backdrop) {
      const progress = Math.min(1, Math.max(0, rawDelta / drag.panelHeight));
      backdrop.style.opacity = (1 - progress * 0.65).toFixed(3);
    }
  };

  const finishSheetDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== (event.pointerId ?? 0)) return;
    dragRef.current = null;

    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore in synthetic jsdom environments
    }

    const wasDragging = drag.isDragging;
    const rawDelta = Number.isFinite(event.clientY)
      ? event.clientY - drag.startY
      : 0;
    const threshold = Math.min(
      SHEET_DISMISS_DISTANCE_PX,
      drag.panelHeight * SHEET_DISMISS_RATIO,
    );

    resetSheetInlineStyles();

    if (
      !cancelled &&
      wasDragging &&
      dismissibleRef.current &&
      onCloseRef.current &&
      (rawDelta >= threshold ||
        (rawDelta > 24 && drag.velocityY >= SHEET_DISMISS_VELOCITY_PX_PER_MS))
    ) {
      onCloseRef.current();
    }
  };

  if (!open) return null;

  return (
    <div
      ref={backdropRef}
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
        aria-describedby={subtitle ? subtitleId : undefined}
        tabIndex={-1}
        className={`og-modal-panel og-modal-panel--${size}`}
      >
        <div
          className="og-modal-drag-zone"
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={(e) => finishSheetDrag(e, false)}
          onPointerCancel={(e) => finishSheetDrag(e, true)}
          onLostPointerCapture={(e) => finishSheetDrag(e, true)}
        >
          <div className="og-modal-grabber" aria-hidden="true" />

          {title || (dismissible && onClose) ? (
            <div className="og-modal-header">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
                {title ? (
                  <h2 id={titleId} className="og-modal-title">
                    {title}
                  </h2>
                ) : null}
                {subtitle ? (
                  <p
                    id={subtitleId}
                    style={{ fontSize: 'var(--fs-body)', color: 'var(--text-secondary)', maxWidth: '65ch' }}
                  >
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
        </div>

        <div className="og-modal-body">{children}</div>

        {footer ? <div className="og-modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}
