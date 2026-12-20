// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../src/client/i18n/use-i18n';
import { Input, Modal, Select } from '../../src/client/components/ui';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function ClearableSearchHarness() {
  const [value, setValue] = useState('Chorsu');
  return (
    <Input
      label="Qidirish"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      clearable
      onClear={() => setValue('')}
      clearLabel="Tozalash"
      required
    />
  );
}

describe('Astryx Audit #6 — Input, Select & DialogScrollingContent contracts', () => {
  it('wires aria-describedby, aria-invalid, and aria-required on Select', () => {
    const { rerender } = render(
      <Select label="Valyuta" hint="Asosiy valyutani tanlang" required>
        <option value="UZS">UZS</option>
        <option value="USD">USD</option>
      </Select>,
    );

    const select = screen.getByLabelText('Valyuta');
    expect(select.getAttribute('aria-required')).toBe('true');
    expect(select.getAttribute('aria-invalid')).toBeNull();
    const hintId = select.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId!)?.textContent).toBe('Asosiy valyutani tanlang');

    rerender(
      <Select label="Valyuta" error="Valyuta tanlanishi shart" required>
        <option value="UZS">UZS</option>
      </Select>,
    );

    expect(select.getAttribute('aria-invalid')).toBe('true');
    const errorId = select.getAttribute('aria-describedby');
    expect(errorId).toBeTruthy();
    expect(document.getElementById(errorId!)?.textContent).toBe('Valyuta tanlanishi shart');
  });

  it('renders a clear button on clearable Input when non-empty, clears value, and restores focus', () => {
    render(<ClearableSearchHarness />);

    const input = screen.getByLabelText('Qidirish') as HTMLInputElement;
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(input.value).toBe('Chorsu');

    const clearBtn = screen.getByRole('button', { name: 'Tozalash' });
    fireEvent.click(clearBtn);

    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('button', { name: 'Tozalash' })).toBeNull();
  });

  it('wires aria-labelledby, aria-describedby, and scrollable body + pinned footer on Modal', () => {
    const { container } = render(
      <I18nProvider>
        <Modal
          open
          onClose={() => undefined}
          title="Xarajat kiritish"
          subtitle="Oflayn saqlanadi va tarmoqda sinxronlanadi"
          footer={<button type="button">Saqlash</button>}
        >
          <p>Forma mazmuni</p>
        </Modal>
      </I18nProvider>,
    );

    const dialog = screen.getByRole('dialog');
    const titleId = dialog.getAttribute('aria-labelledby');
    const subtitleId = dialog.getAttribute('aria-describedby');
    expect(titleId).toBeTruthy();
    expect(subtitleId).toBeTruthy();
    expect(document.getElementById(titleId!)?.textContent).toBe('Xarajat kiritish');
    expect(document.getElementById(subtitleId!)?.textContent).toBe(
      'Oflayn saqlanadi va tarmoqda sinxronlanadi',
    );
    expect(container.querySelector('.og-modal-body')).toBeTruthy();
    expect(container.querySelector('.og-modal-footer')).toBeTruthy();
  });
});
