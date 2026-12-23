import React from 'react';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  /** Optional compact icon badge for permission-restricted views. */
  visual?: 'none' | 'icon';
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({
  icon,
  visual = 'none',
  title,
  description,
  action,
}: EmptyStateProps): React.ReactElement {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        textAlign: 'left',
        padding: '18px 0 20px',
        gap: '10px',
      }}
    >
      {visual === 'icon' && icon ? (
        <div
          style={{
            width: '40px',
            height: '40px',
            borderRadius: '9999px',
            border: '1px solid var(--border-hairline)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-secondary)',
          }}
          aria-hidden="true"
        >
          {icon}
        </div>
      ) : null}
      <div style={{ maxWidth: '46ch', display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <p style={{ fontSize: '15px', fontWeight: 500, lineHeight: 1.3, color: 'var(--text-heading)' }}>
          {title}
        </p>
        {description ? (
          <p style={{ fontSize: 'var(--fs-small)', lineHeight: 1.45, color: 'var(--text-secondary)' }}>
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div style={{ marginTop: '2px' }}>{action}</div> : null}
    </div>
  );
}
