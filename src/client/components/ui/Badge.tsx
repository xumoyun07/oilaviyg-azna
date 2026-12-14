import React from 'react';

export type BadgeTone =
  | 'neutral'
  | 'accent'
  | 'positive'
  | 'warning'
  | 'danger';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: BadgeSize;
  dot?: boolean;
}

export function Badge({
  tone = 'neutral',
  size = 'sm',
  dot = false,
  className = '',
  children,
  ...rest
}: BadgeProps): React.ReactElement {
  const classes = [
    'og-badge',
    `og-badge--${tone}`,
    `og-badge--${size}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes} {...rest}>
      {dot ? <span className="og-badge__dot" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
