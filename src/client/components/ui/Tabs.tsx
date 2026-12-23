import React, { useRef } from 'react';

export interface TabItem {
  id: string;
  label: string;
  badge?: string | number;
  icon?: React.ReactNode;
}

export interface TabsProps {
  tabs: readonly TabItem[];
  activeTab: string;
  onChange: (id: string) => void;
  variant?: 'pill' | 'underline';
  fullWidth?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function Tabs({
  tabs,
  activeTab,
  onChange,
  variant = 'pill',
  fullWidth = false,
  disabled = false,
  ariaLabel,
  className = '',
}: TabsProps): React.ReactElement {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const classes = [
    `og-tabs--${variant}`,
    fullWidth ? 'og-tabs--full' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const selectAndFocusIndex = (targetIndex: number) => {
    const target = tabs[targetIndex];
    if (!target) return;
    onChange(target.id);
    tabRefs.current[targetIndex]?.focus();
  };

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (disabled || tabs.length === 0) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      selectAndFocusIndex((index + 1) % tabs.length);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      selectAndFocusIndex((index - 1 + tabs.length) % tabs.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      selectAndFocusIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      selectAndFocusIndex(tabs.length - 1);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      className={classes}
      style={disabled ? { opacity: 0.65 } : undefined}
    >
      {tabs.map((tab, idx) => {
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={disabled}
            tabIndex={selected && !disabled ? 0 : -1}
            className="og-tab"
            style={disabled ? { cursor: 'not-allowed' } : undefined}
            onClick={() => {
              if (!disabled) onChange(tab.id);
            }}
            onKeyDown={(e) => handleKeyDown(e, idx)}
          >
            {tab.icon ? (
              <span style={{ display: 'inline-flex', flexShrink: 0 }} aria-hidden="true">
                {tab.icon}
              </span>
            ) : null}
            <span>{tab.label}</span>
            {tab.badge !== undefined ? (
              <span className="tabular-nums" style={{ opacity: 0.78, fontSize: 'var(--fs-small)' }}>
                {tab.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
