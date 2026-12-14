import React from 'react';

export type CardVariant = 'default' | 'elevated' | 'bordered';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  variant?: CardVariant;
  padding?: CardPadding;
  as?: 'div' | 'section' | 'article';
}

export function Card({
  variant = 'default',
  padding = 'md',
  as: Component = 'div',
  className = '',
  children,
  ...rest
}: CardProps): React.ReactElement {
  const classes = [
    'og-card',
    variant === 'elevated' ? 'og-card--elevated' : '',
    variant === 'bordered' ? 'og-card--bordered' : '',
    `og-card--pad-${padding}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Component className={classes} {...rest}>
      {children}
    </Component>
  );
}
