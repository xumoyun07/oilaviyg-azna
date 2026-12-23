import React from 'react';
import type { LucideIcon } from 'lucide-react';

export interface FactProps {
  icon: LucideIcon;
  children: React.ReactNode;
}

/** A small fact with its own icon: a date, a payment method, a frequency. */
export function Fact({ icon: Icon, children }: FactProps): React.ReactElement {
  return (
    <span className="og-fact">
      <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}

/** The first letter of a name in a circle. */
export function PersonMark({
  name,
  large = false,
}: {
  name: string;
  large?: boolean;
}): React.ReactElement {
  return (
    <span
      className={`og-fact__letter${large ? ' og-fact__letter--large' : ''}`}
      aria-hidden="true"
    >
      {[...name.trim()][0]?.toLocaleUpperCase()}
    </span>
  );
}

/** A person is always a letter in a circle and a name, never a plain word among other words. */
export function PersonFact({ name }: { name: string }): React.ReactElement {
  return (
    <span className="og-fact og-fact--person" title={name}>
      <PersonMark name={name} />
      <span>{name}</span>
    </span>
  );
}
