import React from 'react';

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
}

export function Tabs({
  tabs,
  activeTab,
  onChange,
  variant = 'pill',
  fullWidth = false,
  disabled = false,
  ariaLabel,
}: TabsProps): React.ReactElement {
  const classes = [
    `og-tabs--${variant}`,
    fullWidth ? 'og-tabs--full' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (disabled || tabs.length === 0) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      const next = tabs[(index + 1) % tabs.length];
      if (next) onChange(next.id);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const prev = tabs[(index - 1 + tabs.length) % tabs.length];
      if (prev) onChange(prev.id);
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
              <span style={{ display: 'inline-flex' }} aria-hidden="true">
                {tab.icon}
              </span>
            ) : null}
            <span>{tab.label}</span>
            {tab.badge !== undefined ? (
              <span className="tabular-nums" style={{ opacity: 0.78, fontSize: '12px' }}>
                {tab.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
