// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { Modal, ToastProvider, useToast } from '../../src/client/components/ui';
import { I18nProvider } from '../../src/client/i18n/use-i18n';

if (typeof window !== 'undefined' && typeof window.PointerEvent === 'undefined') {
  class JSDOMPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? 'mouse';
    }
  }
  (window as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent =
    JSDOMPointerEvent as unknown as typeof PointerEvent;
}

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = hexToRelativeLuminance(fgHex);
  const l2 = hexToRelativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function ModalFocusTrapHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open modal
      </button>
      <button type="button">Background button</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Yangi limit">
        <input aria-label="First field" />
        <button type="button">Confirm action</button>
      </Modal>
    </div>
  );
}

function ToastDragBlurHarness() {
  const { showToast } = useToast();
  return (
    <button
      type="button"
      onClick={() => showToast({ message: 'Saqlandi', durationMs: 2000 })}
    >
      Show toast
    </button>
  );
}

describe('Impeccable Technical & UX Audit Hardening', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('meets WCAG AA 4.5:1 contrast across Shares Light and Slash Dark text tokens', () => {
    const tokensCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/client/styles/tokens.css'),
      'utf8',
    );
    const darkBlockStart = tokensCss.indexOf("[data-theme='dark']");
    expect(darkBlockStart).toBeGreaterThan(0);

    const lightSection = tokensCss.slice(0, darkBlockStart);
    const darkSection = tokensCss.slice(darkBlockStart);

    const extractToken = (block: string, name: string): string => {
      const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
      expect(match?.[1], `Missing hex token ${name}`).toBeTruthy();
      return match![1]!;
    };

    // Shares Light pairs (page #ffffff & card/panel #f6f6f6)
    const lightPage = extractToken(lightSection, '--bg-page');
    const lightCard = extractToken(lightSection, '--bg-card');
    const lightSecondary = extractToken(lightSection, '--text-secondary');
    const lightMuted = extractToken(lightSection, '--text-muted');
    const lightPositive = extractToken(lightSection, '--sem-positive');
    const lightWarning = extractToken(lightSection, '--sem-warning');

    expect(contrastRatio(lightSecondary, lightCard)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightMuted, lightPage)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightMuted, lightCard)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightPositive, lightPage)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightWarning, lightPage)).toBeGreaterThanOrEqual(4.5);

    // Slash Dark pairs (page #08080a & input/panel #121317)
    const darkPage = extractToken(darkSection, '--bg-page');
    const darkPanel = extractToken(darkSection, '--bg-panel');
    const darkSecondary = extractToken(darkSection, '--text-secondary');
    const darkMuted = extractToken(darkSection, '--text-muted');

    expect(contrastRatio(darkSecondary, darkPanel)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(darkMuted, darkPage)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(darkMuted, darkPanel)).toBeGreaterThanOrEqual(4.5);
  });

  it('traps Tab/Shift+Tab inside Modal, localizes Close button, and restores focus to trigger on close', () => {
    render(
      <I18nProvider initialLocale="ru">
        <ModalFocusTrapHarness />
      </I18nProvider>,
    );

    const openBtn = screen.getByRole('button', { name: 'Open modal' });
    openBtn.focus();
    expect(openBtn).toHaveFocus();

    fireEvent.click(openBtn);

    // Close button uses Russian localized aria-label ("Закрыть") and Modal title uses UI sans class
    const closeBtn = screen.getByRole('button', { name: 'Закрыть' });
    const firstField = screen.getByLabelText('First field');
    const confirmBtn = screen.getByRole('button', { name: 'Confirm action' });
    expect(screen.getByText('Yangi limit')).toHaveClass('og-modal-title');

    // First focusable element inside modal receives initial focus (Close button in header)
    expect(closeBtn).toHaveFocus();

    // Shift+Tab from first focusable wraps to last focusable inside modal
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(confirmBtn).toHaveFocus();

    // Tab from last focusable wraps back to first focusable inside modal
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: false });
    expect(closeBtn).toHaveFocus();

    // Focus field then press Escape -> modal closes and focus returns to trigger button
    firstField.focus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(openBtn).toHaveFocus();
  });

  it('clears Toast drag state and resumes countdown cleanly when window loses focus mid-drag', () => {
    render(
      <I18nProvider initialLocale="uz">
        <ToastProvider>
          <ToastDragBlurHarness />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show toast' }));
    const toastEl = screen.getByTestId('og-toast');
    expect(
      screen.getByRole('button', { name: 'Bildirishnomani yopish' }),
    ).toBeInTheDocument();

    // Start dragging downward slightly (not enough to dismiss)
    fireEvent.pointerDown(toastEl, { pointerId: 2, clientY: 100 });
    fireEvent.pointerMove(toastEl, { pointerId: 2, clientY: 118 });
    expect(toastEl.dataset.dragging).toBe('true');
    expect(toastEl.style.getPropertyValue('--toast-drag-y')).toBe('18.0px');

    // Window blur mid-gesture must release dragging state and resume countdown
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(toastEl.dataset.dragging).toBeUndefined();
    expect(toastEl.style.getPropertyValue('--toast-drag-y')).toBe('');

    act(() => {
      vi.advanceTimersByTime(2200);
    });
    expect(screen.queryByTestId('og-toast')).not.toBeInTheDocument();
  });
});
