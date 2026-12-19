import React, { useId } from 'react';

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  labelTrailing?: React.ReactNode;
  error?: string;
  hint?: string;
  leftIcon?: React.ReactNode;
  rightSlot?: React.ReactNode;
  monospace?: boolean;
  tabular?: boolean;
  boxRadius?: boolean;
  fullWidth?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  function Input(
    {
      id,
      label,
      labelTrailing,
      error,
      hint,
      leftIcon,
      rightSlot,
      monospace = false,
      tabular = false,
      boxRadius = false,
      fullWidth = true,
      className = '',
      ...rest
    },
    ref,
  ) {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const hintId = hint ? `${inputId}-hint` : undefined;
    const errorId = error ? `${inputId}-error` : undefined;

    const inputClasses = [
      'og-input',
      leftIcon ? 'og-input--with-left' : '',
      rightSlot ? 'og-input--with-right' : '',
      boxRadius ? 'og-input--box' : '',
      monospace ? 'og-input--mono' : '',
      tabular ? 'tabular-nums' : '',
      error ? 'og-input--error' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div className={`og-field ${fullWidth ? 'og-field--full' : ''}`}>
        {label || labelTrailing ? (
          labelTrailing ? (
            <div className="og-field__header">
              {label ? (
                <label htmlFor={inputId} className="og-field__label">
                  {label}
                </label>
              ) : (
                <span />
              )}
              {labelTrailing}
            </div>
          ) : label ? (
            <label htmlFor={inputId} className="og-field__label">
              {label}
            </label>
          ) : null
        ) : null}
        <div className="og-input-wrap">
          {leftIcon ? (
            <span className="og-input__icon-left" aria-hidden="true">
              {leftIcon}
            </span>
          ) : null}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : hintId}
            className={inputClasses}
            {...rest}
          />
          {rightSlot ? (
            <span className="og-input__slot-right">{rightSlot}</span>
          ) : null}
        </div>
        {error ? (
          <span id={errorId} className="og-field__error" role="alert">
            {error}
          </span>
        ) : hint ? (
          <span id={hintId} className="og-field__hint">
            {hint}
          </span>
        ) : null}
      </div>
    );
  },
);

export interface SelectProps
  extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  hint?: string;
  fullWidth?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  function Select(
    {
      id,
      label,
      error,
      hint,
      fullWidth = true,
      className = '',
      children,
      ...rest
    },
    ref,
  ) {
    const generatedId = useId();
    const selectId = id ?? generatedId;

    return (
      <div className={`og-field ${fullWidth ? 'og-field--full' : ''}`}>
        {label ? (
          <label htmlFor={selectId} className="og-field__label">
            {label}
          </label>
        ) : null}
        <select
          ref={ref}
          id={selectId}
          aria-invalid={error ? true : undefined}
          className={`og-input og-input--box ${error ? 'og-input--error' : ''} ${className}`}
          {...rest}
        >
          {children}
        </select>
        {error ? (
          <span className="og-field__error" role="alert">
            {error}
          </span>
        ) : hint ? (
          <span className="og-field__hint">{hint}</span>
        ) : null}
      </div>
    );
  },
);
