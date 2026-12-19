import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      fullWidth = false,
      icon,
      disabled,
      className = '',
      type = 'button',
      children,
      ...rest
    },
    ref,
  ) {
    const classes = [
      'og-btn',
      `og-btn--${variant}`,
      `og-btn--${size}`,
      fullWidth ? 'og-btn--full' : '',
      loading ? 'og-btn--loading' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={classes}
        {...rest}
      >
        <span className="og-btn__body">
          {icon ? (
            <span style={{ display: 'inline-flex', alignItems: 'center' }} aria-hidden="true">
              {icon}
            </span>
          ) : null}
          {children}
        </span>
        {loading ? (
          <span className="og-btn__spinner" aria-hidden="true">
            <Loader2 size={16} strokeWidth={1.75} className="og-spin" />
          </span>
        ) : null}
      </button>
    );
  },
);
