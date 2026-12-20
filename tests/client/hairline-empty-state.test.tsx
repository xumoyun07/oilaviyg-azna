// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, HairlineLedgerTray } from '../../src/client/components/ui';

class JSDOMPointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;

  constructor(type: string, params: PointerEventInit = {}) {
    super(type, params);
    this.pointerId = params.pointerId ?? 1;
    this.pointerType = params.pointerType ?? 'mouse';
  }
}

if (typeof window !== 'undefined' && typeof window.PointerEvent === 'undefined') {
  (window as unknown as Record<string, unknown>).PointerEvent = JSDOMPointerEvent;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Hairline Audit #4 — HairlineLedgerTray & EmptyState', () => {
  it('renders an isometric 4-slot ledger tray with zero SVG text and a single rest highlight', () => {
    const { container } = render(<HairlineLedgerTray width={200} />);

    const svg = screen.getByTestId('hairline-ledger-tray');
    expect(svg.getAttribute('viewBox')).toBe('0 0 400 320');
    expect(svg.getAttribute('aria-hidden')).toBe('true');

    // Hairline Rule 10: zero text inside the SVG
    expect(container.querySelectorAll('text')).toHaveLength(0);

    // 4 currency slot dividers with populated Frame-0 geometry
    const slots = container.querySelectorAll('g[data-slot]');
    expect(slots).toHaveLength(4);
    slots.forEach((slot) => {
      const paths = slot.querySelectorAll('path');
      expect(paths.length).toBeGreaterThanOrEqual(4);
      paths.forEach((p) => {
        expect(p.getAttribute('d')).toMatch(/^M-?\d/);
      });
    });

    // Hairline Rule 04: strictly one divider carries the bright highlight at rest (slot 1)
    const slot1 = container.querySelector('g[data-slot="1"]')!;
    const slot2 = container.querySelector('g[data-slot="2"]')!;
    expect(slot1.querySelectorAll('.og-hl-hi')).toHaveLength(2); // face + header rule
    expect(slot2.querySelectorAll('.og-hl-hi')).toHaveLength(0);
    expect(container.querySelectorAll('.og-hl-hi')).toHaveLength(2);
  });

  it('transfers the single highlight cleanly on pointer move across rest bands and resets on leave', () => {
    const { container } = render(<HairlineLedgerTray width={200} />);
    const svg = screen.getByTestId('hairline-ledger-tray') as unknown as SVGSVGElement;

    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 320,
      right: 400,
      bottom: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Move pointer over slot 2's static rest band (202, 138 in 400x320 space)
    fireEvent(
      svg,
      new window.PointerEvent('pointermove', {
        bubbles: true,
        clientX: 202,
        clientY: 138,
        pointerType: 'mouse',
      }),
    );

    const slot1 = container.querySelector('g[data-slot="1"]')!;
    const slot2 = container.querySelector('g[data-slot="2"]')!;
    expect(slot2.querySelectorAll('.og-hl-hi')).toHaveLength(2);
    expect(slot1.querySelectorAll('.og-hl-hi')).toHaveLength(0);
    expect(container.querySelectorAll('.og-hl-hi')).toHaveLength(2);

    // Leaving the figure restores the single highlight to front slot 1
    fireEvent(
      svg,
      new window.PointerEvent('pointerleave', {
        bubbles: true,
        pointerType: 'mouse',
      }),
    );

    expect(slot1.querySelectorAll('.og-hl-hi')).toHaveLength(2);
    expect(slot2.querySelectorAll('.og-hl-hi')).toHaveLength(0);
  });

  it('renders HairlineLedgerTray by default in EmptyState and supports visual="icon" for restricted views', () => {
    const { rerender } = render(
      <EmptyState
        title="Hali yozuv yo'q"
        description="Birinchi xarajatni kiriting"
      />,
    );

    expect(screen.getByTestId('hairline-ledger-tray')).toBeTruthy();
    expect(screen.getByText("Hali yozuv yo'q")).toBeTruthy();

    rerender(
      <EmptyState
        visual="icon"
        icon={<span data-testid="lock-badge">LOCK</span>}
        title="Cheklangan ko'rinish"
      />,
    );

    expect(screen.queryByTestId('hairline-ledger-tray')).toBeNull();
    expect(screen.getByTestId('lock-badge')).toBeTruthy();
  });
});
