import React, { useId } from 'react';

export interface ChoiceGroupProps<T extends string> {
  /** Shown above the choices. Without it give `ariaLabel`. */
  label?: string;
  ariaLabel?: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** Two to four choices are all in sight: one tap, no list to open. */
export function ChoiceGroup<T extends string>({
  label,
  ariaLabel,
  value,
  options,
  onChange,
  disabled = false,
}: ChoiceGroupProps<T>): React.ReactElement {
  const labelId = useId();
  const group = (
    <div
      className="og-segment"
      role="group"
      aria-label={label ? undefined : ariaLabel}
      aria-labelledby={label ? labelId : undefined}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="og-segment__option"
          aria-pressed={value === option.value}
          disabled={disabled}
          onClick={() => {
            if (value !== option.value) onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
  if (!label) return group;
  return (
    <div className="og-field og-field--full">
      <span className="og-field__label" id={labelId}>
        {label}
      </span>
      {group}
    </div>
  );
}
