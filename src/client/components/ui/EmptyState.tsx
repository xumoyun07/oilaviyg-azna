import React from 'react';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: EmptyStateProps): React.ReactElement {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: '48px 24px',
        gap: '14px',
      }}
    >
      {icon ? (
        <div
          style={{
            width: '48px',
            height: '48px',
            borderRadius: '9999px',
            border: '1px solid var(--border-hairline)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--accent-editorial)',
          }}
          aria-hidden="true"
        >
          {icon}
        </div>
      ) : null}
      <div style={{ maxWidth: '380px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <p style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-heading)' }}>
          {title}
        </p>
        {description ? (
          <p style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div style={{ marginTop: '4px' }}>{action}</div> : null}
    </div>
  );
}
