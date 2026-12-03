import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { formatErrorMessage, ERROR_MESSAGES } from './errorCatalog';
import { setActiveLanguage } from '../i18n/translate';

describe('payment-plan check-in error catalog', () => {
  beforeEach(() => {
    setActiveLanguage('ar');
  });

  afterEach(() => {
    setActiveLanguage('en');
  });

  it('marks deposit/installment overdue entries as preferCatalog', () => {
    expect(ERROR_MESSAGES.PACKAGE_DEPOSIT_OVERDUE.preferCatalog).toBe(true);
    expect(ERROR_MESSAGES.PACKAGE_INSTALLMENT_OVERDUE.preferCatalog).toBe(true);
  });

  it('localizes PACKAGE_DEPOSIT_OVERDUE from catalog, not API English', () => {
    const msg = formatErrorMessage(
      'PACKAGE_DEPOSIT_OVERDUE',
      { dueDate: '2026-03-10' },
      'Cannot check in — package deposit is overdue (due 2026-03-10). Settle the remaining balance to restore access.',
    );
    expect(msg).toContain('2026-03-10');
    expect(msg).toMatch(/عربون|الحضور/);
    expect(msg).not.toMatch(/Cannot check in/);
  });

  it('localizes PACKAGE_INSTALLMENT_OVERDUE from catalog', () => {
    const msg = formatErrorMessage(
      'PACKAGE_INSTALLMENT_OVERDUE',
      { dueDate: '2026-04-01' },
      'English API message should be ignored',
    );
    expect(msg).toContain('2026-04-01');
    expect(msg).toMatch(/قسط|الحضور/);
  });

  it('falls back to English catalog text when language is en', () => {
    setActiveLanguage('en');
    const msg = formatErrorMessage(
      'PACKAGE_DEPOSIT_OVERDUE',
      { dueDate: '2026-03-10' },
      null,
    );
    expect(msg).toMatch(/2nd deposit is late \(expected 2026-03-10\)/);
  });

  it('localizes PACKAGE_DEPOSIT_UNSETTLED', () => {
    const msg = formatErrorMessage(
      'PACKAGE_DEPOSIT_UNSETTLED',
      {},
      'English API message should be ignored',
    );
    expect(msg).toMatch(/عربون|الحضور|مسوّى/);
    expect(msg).not.toMatch(/Cannot check in/);
  });
});
