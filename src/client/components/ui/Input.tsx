import React, { useId, useRef } from 'react';
import { ChevronDown, X } from 'lucide-react';

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  labelTrailing?: React.ReactNode;
  labelHint?: string;
  error?: string;
  hint?: string;
  leftIcon?: React.ReactNode;
  rightSlot?: React.ReactNode;
  clearable?: boolean;
  onClear?: () => void;
  clearLabel?: string;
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
      labelHint,
      error,
      hint,
      leftIcon,
      rightSlot,
      clearable = false,
      onClear,
      clearLabel = 'Clear',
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
    const internalRef = useRef<HTMLInputElement | null>(null);
    const inputId = id ?? generatedId;
    const hintId = hint ? `${inputId}-hint` : undefined;
    const labelHintId = labelHint ? `${inputId}-label-hint` : undefined;
    const errorId = error ? `${inputId}-error` : undefined;
    const describedBy = [
      error ? errorId : hint ? hintId : null,
      labelHint ? labelHintId : null,
    ]
      .filter(Boolean)
      .join(' ');

    const hasValue =
      typeof rest.value === 'string'
        ? rest.value.length > 0
        : typeof rest.value === 'number'
          ? String(rest.value).length > 0
          : false;
    const showClear = clearable && hasValue && !rest.disabled && !rest.readOnly && Boolean(onClear);
    const hasRightSlot = Boolean(rightSlot) || showClear;

    const assignRef = (node: HTMLInputElement | null) => {
      internalRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    };

    const inputClasses = [
      'og-input',
      leftIcon ? 'og-input--with-left' : '',
      hasRightSlot ? 'og-input--with-right' : '',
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
        {label || labelTrailing || labelHint ? (
          labelTrailing || labelHint ? (
            <div className="og-field__header">
              {label ? (
                <label htmlFor={inputId} className="og-field__label">
                  {label}
                </label>
              ) : (
                <span />
              )}
              {labelHint ? (
                <span id={labelHintId} className="og-field__label-hint">
                  {labelHint}
                </span>
              ) : null}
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
            ref={assignRef}
            id={inputId}
            aria-invalid={error ? true : undefined}
            aria-required={rest.required || undefined}
            aria-describedby={describedBy || undefined}
            className={inputClasses}
            {...rest}
          />
          {showClear ? (
            <span className="og-input__slot-right">
              <button
                type="button"
                className="og-icon-btn og-icon-btn--compact og-input__clear-btn"
                aria-label={clearLabel}
                onClick={() => {
                  onClear?.();
                  internalRef.current?.focus();
                }}
              >
                <X size={14} strokeWidth={1.75} />
              </button>
            </span>
          ) : rightSlot ? (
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
    const hintId = hint ? `${selectId}-hint` : undefined;
    const errorId = error ? `${selectId}-error` : undefined;

    return (
      <div className={`og-field ${fullWidth ? 'og-field--full' : ''}`}>
        {label ? (
          <label htmlFor={selectId} className="og-field__label">
            {label}
          </label>
        ) : null}
        <div className="og-input-wrap">
          <select
            ref={ref}
            id={selectId}
            aria-invalid={error ? true : undefined}
            aria-required={rest.required || undefined}
            aria-describedby={error ? errorId : hintId}
            className={`og-input og-input--box og-select ${error ? 'og-input--error' : ''} ${className}`}
            {...rest}
          >
            {children}
          </select>
          <span className="og-select__chevron" aria-hidden="true">
            <ChevronDown size={15} strokeWidth={1.75} />
          </span>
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