import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n/use-i18n';

export interface ToastOptions {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface ActiveToast extends ToastOptions {
  id: string;
}

interface ToastTimerMeta {
  remainingMs: number;
  startedAt: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

interface DragState {
  id: string;
  pointerId: number;
  startY: number;
  startTime: number;
  element: HTMLDivElement;
}

export interface ToastContextValue {
  showToast: (options: ToastOptions) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => '',
  dismissToast: () => {},
});

const SWIPE_DISMISS_DISTANCE_PX = 36;
const SWIPE_DISMISS_VELOCITY_PX_PER_MS = 0.11;

export function ToastProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<ActiveToast[]>([]);
  const timerMetaRef = useRef<Map<string, ToastTimerMeta>>(new Map());
  const isHoveredRef = useRef(false);
  const isFocusedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const isPausedRef = useRef(false);
  const dragRef = useRef<DragState | null>(null);

  const dismissToast = useCallback((id: string) => {
    const meta = timerMetaRef.current.get(id);
    if (meta?.timer !== null && meta?.timer !== undefined) {
      clearTimeout(meta.timer);
    }
    timerMetaRef.current.delete(id);
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const startSingleTimer = useCallback(
    (id: string, meta: ToastTimerMeta) => {
      if (meta.remainingMs <= 0 || meta.timer !== null) return;
      meta.startedAt = Date.now();
      meta.timer = setTimeout(() => {
        dismissToast(id);
      }, meta.remainingMs);
    },
    [dismissToast],
  );

  const pauseAllTimers = useCallback(() => {
    if (isPausedRef.current) return;
    isPausedRef.current = true;
    const now = Date.now();
    for (const meta of timerMetaRef.current.values()) {
      if (meta.timer !== null) {
        clearTimeout(meta.timer);
        meta.timer = null;
        if (meta.startedAt !== null) {
          const elapsed = Math.max(0, now - meta.startedAt);
          meta.remainingMs = Math.max(150, meta.remainingMs - elapsed);
          meta.startedAt = null;
        }
      }
    }
  }, []);

  const maybeResumeAllTimers = useCallback(() => {
    const docHidden = typeof document !== 'undefined' && document.hidden;
    if (
      isHoveredRef.current ||
      isFocusedRef.current ||
      isDraggingRef.current ||
      docHidden
    ) {
      return;
    }
    if (!isPausedRef.current) return;
    isPausedRef.current = false;
    for (const [id, meta] of timerMetaRef.current.entries()) {
      startSingleTimer(id, meta);
    }
  }, [startSingleTimer]);

  const cancelActiveDrag = useCallback(() => {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    isDraggingRef.current = false;
    delete active.element.dataset.dragging;
    active.element.style.removeProperty('--toast-drag-y');
    try {
      if (active.element.hasPointerCapture?.(active.pointerId)) {
        active.element.releasePointerCapture(active.pointerId);
      }
    } catch {
      // Ignore in synthetic jsdom environments
    }
    maybeResumeAllTimers();
  }, [maybeResumeAllTimers]);

  const showToast = useCallback(
    (options: ToastOptions): string => {
      const id = crypto.randomUUID();
      const durationMs = options.durationMs ?? 5000;

      setToasts((prev) => {
        const evicted = prev.length >= 3 ? prev.slice(0, prev.length - 2) : [];
        for (const old of evicted) {
          const oldMeta = timerMetaRef.current.get(old.id);
          if (oldMeta?.timer) clearTimeout(oldMeta.timer);
          timerMetaRef.current.delete(old.id);
        }
        return [...prev.slice(-2), { ...options, id }];
      });

      if (durationMs > 0) {
        const meta: ToastTimerMeta = {
          remainingMs: durationMs,
          startedAt: null,
          timer: null,
        };
        timerMetaRef.current.set(id, meta);
        const docHidden = typeof document !== 'undefined' && document.hidden;
        if (
          !isPausedRef.current &&
          !isHoveredRef.current &&
          !isFocusedRef.current &&
          !isDraggingRef.current &&
          !docHidden
        ) {
          startSingleTimer(id, meta);
        } else {
          isPausedRef.current = true;
        }
      }

      return id;
    },
    [startSingleTimer],
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const handleVisibilityChange = () => {
      if (document.hidden) {
        cancelActiveDrag();
        pauseAllTimers();
      } else {
        maybeResumeAllTimers();
      }
    };
    const handleWindowBlur = () => {
      cancelActiveDrag();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [cancelActiveDrag, maybeResumeAllTimers, pauseAllTimers]);

  useEffect(() => {
    if (toasts.length === 0) {
      dragRef.current = null;
      isHoveredRef.current = false;
      isFocusedRef.current = false;
      isDraggingRef.current = false;
      isPausedRef.current = false;
    }
  }, [toasts.length]);

  useEffect(() => {
    const metas = timerMetaRef.current;
    return () => {
      for (const meta of metas.values()) {
        if (meta.timer !== null) {
          clearTimeout(meta.timer);
        }
      }
      metas.clear();
    };
  }, []);

  const handleToastPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    id: string,
  ) => {
    if (!Number.isFinite(event.clientY)) return;
    if (dragRef.current !== null) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button')) return;
    dragRef.current = {
      id,
      pointerId: event.pointerId ?? 0,
      startY: event.clientY,
      startTime: Date.now(),
      element: event.currentTarget,
    };
    isDraggingRef.current = true;
    pauseAllTimers();
    event.currentTarget.dataset.dragging = 'true';
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events in jsdom may not implement pointer capture
    }
  };

  const handleToastPointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
    id: string,
  ) => {
    const active = dragRef.current;
    const pid = event.pointerId ?? 0;
    if (!active || active.id !== id || active.pointerId !== pid || !Number.isFinite(event.clientY)) {
      return;
    }
    const rawDelta = event.clientY - active.startY;
    const dampedY = rawDelta >= 0 ? rawDelta : rawDelta * 0.22;
    event.currentTarget.style.setProperty('--toast-drag-y', `${dampedY.toFixed(1)}px`);
  };

  const finishToastDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    id: string,
    cancelled: boolean,
  ) => {
    const active = dragRef.current;
    const pid = event.pointerId ?? 0;
    if (!active || active.id !== id || active.pointerId !== pid) return;
    dragRef.current = null;
    isDraggingRef.current = false;
    delete event.currentTarget.dataset.dragging;

    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore in synthetic jsdom pointer events
    }

    if (!cancelled && Number.isFinite(event.clientY)) {
      const deltaY = event.clientY - active.startY;
      const elapsedMs = Math.max(1, Date.now() - active.startTime);
      const velocityY = deltaY / elapsedMs;
      if (
        deltaY >= SWIPE_DISMISS_DISTANCE_PX ||
        (deltaY > 10 && velocityY > SWIPE_DISMISS_VELOCITY_PX_PER_MS)
      ) {
        dismissToast(id);
        maybeResumeAllTimers();
        return;
      }
    }

    event.currentTarget.style.removeProperty('--toast-drag-y');
    maybeResumeAllTimers();
  };

  const value = useMemo<ToastContextValue>(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 ? (
        <div
          className="og-toast-stack"
          role="status"
          aria-live="polite"
          onPointerEnter={() => {
            isHoveredRef.current = true;
            pauseAllTimers();
          }}
          onPointerLeave={() => {
            isHoveredRef.current = false;
            maybeResumeAllTimers();
          }}
          onFocus={() => {
            isFocusedRef.current = true;
            pauseAllTimers();
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              isFocusedRef.current = false;
              maybeResumeAllTimers();
            }
          }}
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="og-toast"
              data-testid="og-toast"
              onPointerDown={(e) => handleToastPointerDown(e, toast.id)}
              onPointerMove={(e) => handleToastPointerMove(e, toast.id)}
              onPointerUp={(e) => finishToastDrag(e, toast.id, false)}
              onPointerCancel={(e) => finishToastDrag(e, toast.id, true)}
              onLostPointerCapture={(e) => finishToastDrag(e, toast.id, true)}
            >
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                {toast.message}
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                {toast.actionLabel && toast.onAction ? (
                  <button
                    type="button"
                    className="og-toast__action"
                    onClick={() => {
                      toast.onAction?.();
                      dismissToast(toast.id);
                    }}
                  >
                    {toast.actionLabel}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="og-toast__close"
                  onClick={() => dismissToast(toast.id)}
                  aria-label={t('app.dismissNotification')}
                >
                  <X size={14} strokeWidth={1.75} />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
