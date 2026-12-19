// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Button, Input, Tabs, ToastProvider, useToast } from '../../src/client/components/ui';
import { PlanningProgressBar } from '../../src/client/components/planning/planning-helpers';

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

function ToastTriggerHarness({ durationMs = 2000 }: { durationMs?: number }) {
  const { showToast } = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        showToast({
          message: 'Amal saqlandi',
          actionLabel: 'Bekor qilish',
          onAction: () => {},
          durationMs,
        })
      }
    >
      Trigger toast
    </button>
  );
}

function TabsHarness() {
  const [active, setActive] = useState('budgets');
  return (
    <Tabs
      ariaLabel="Rejalashtirish"
      activeTab={active}
      onChange={setActive}
      tabs={[
        { id: 'budgets', label: 'Limitlar' },
        { id: 'recurring', label: 'Doimiy' },
        { id: 'debts', label: 'Qarzlar' },
        { id: 'goals', label: 'Maqsadlar' },
      ]}
    />
  );
}

describe('Emil Kowalski Design-Engineering Interaction Polish', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('pauses Toast countdown while pointer hovers and resumes remaining time on leave', () => {
    render(
      <ToastProvider>
        <ToastTriggerHarness durationMs={2000} />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger toast' }));
    expect(screen.getByText('Amal saqlandi')).toBeInTheDocument();

    // Advance 1200ms of 2000ms (~800ms remaining)
    act(() => {
      vi.advanceTimersByTime(1200);
    });
    expect(screen.getByText('Amal saqlandi')).toBeInTheDocument();

    // Hover over toast stack -> timer must pause even after 5000ms
    const stack = screen.getByRole('status');
    fireEvent.pointerEnter(stack);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('Amal saqlandi')).toBeInTheDocument();

    // Pointer leaves -> remaining ~800ms resumes and dismisses cleanly
    fireEvent.pointerLeave(stack);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByText('Amal saqlandi')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.queryByText('Amal saqlandi')).not.toBeInTheDocument();
  });

  it('pauses Toast countdown when document tab becomes hidden and dismisses on downward swipe', () => {
    render(
      <ToastProvider>
        <ToastTriggerHarness durationMs={1500} />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger toast' }));
    expect(screen.getByText('Amal saqlandi')).toBeInTheDocument();

    // Simulate switching away from browser tab
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText('Amal saqlandi')).toBeInTheDocument();

    // Return to tab and swipe toast downward (>= 36px) to dismiss immediately
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    const toastEl = screen.getByTestId('og-toast');
    fireEvent.pointerDown(toastEl, { pointerId: 1, clientY: 100 });
    fireEvent.pointerMove(toastEl, { pointerId: 1, clientY: 148 });
    fireEvent.pointerUp(toastEl, { pointerId: 1, clientY: 148 });

    expect(screen.queryByText('Amal saqlandi')).not.toBeInTheDocument();
  });

  it('moves DOM focus synchronously with ArrowRight, ArrowLeft, Home, and End in Tabs', () => {
    render(<TabsHarness />);

    const firstTab = screen.getByRole('tab', { name: 'Limitlar' });
    const secondTab = screen.getByRole('tab', { name: 'Doimiy' });
    const fourthTab = screen.getByRole('tab', { name: 'Maqsadlar' });

    firstTab.focus();
    expect(firstTab).toHaveFocus();

    fireEvent.keyDown(firstTab, { key: 'ArrowRight' });
    expect(secondTab).toHaveAttribute('aria-selected', 'true');
    expect(secondTab).toHaveFocus();

    fireEvent.keyDown(secondTab, { key: 'End' });
    expect(fourthTab).toHaveAttribute('aria-selected', 'true');
    expect(fourthTab).toHaveFocus();

    fireEvent.keyDown(fourthTab, { key: 'Home' });
    expect(firstTab).toHaveAttribute('aria-selected', 'true');
    expect(firstTab).toHaveFocus();
  });

  it('keeps Button accessible name intact when loading and renders Input labelTrailing cleanly', () => {
    render(
      <div>
        <Button loading>Saqlash</Button>
        <Input
          label="Summa"
          defaultValue="45000 + 15000"
          labelTrailing={<span>= 60 000 so&apos;m</span>}
        />
        <PlanningProgressBar percent={65} label="Oziq-ovqat" />
      </div>,
    );

    const saveBtn = screen.getByRole('button', { name: 'Saqlash' });
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveClass('og-btn--loading');
    expect(saveBtn).toHaveAttribute('aria-busy', 'true');

    const amountInput = screen.getByLabelText('Summa');
    expect(amountInput).toHaveValue('45000 + 15000');
    expect(screen.getByText("= 60 000 so'm")).toBeInTheDocument();

    const progressBar = screen.getByRole('progressbar', { name: 'Oziq-ovqat' });
    const fill = progressBar.querySelector('.og-progress-fill') as HTMLElement;
    expect(fill).not.toBeNull();
    expect(fill.style.transform).toBe('scaleX(0.6500)');
  });
});
