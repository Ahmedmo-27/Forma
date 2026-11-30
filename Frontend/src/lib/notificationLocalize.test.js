import { describe, it, expect } from 'vitest';
import { localizeNotification } from './notificationLocalize';
import { translate } from '../i18n/translate';

const tAr = (key, vars) => translate('ar', key, vars);
const tEn = (key, vars) => translate('en', key, vars);

describe('localizeNotification', () => {
  it('localizes package deposit overdue for Arabic', () => {
    const copy = localizeNotification({
      type: 'package_payment_overdue',
      title: 'Member deposit overdue',
      message: "Ada's package deposit was due 2026-03-01. Check-in is blocked until settled.",
      metadata: { kind: 'deposit', memberName: 'Ada', dueAt: '2026-03-01' },
    }, tAr);

    expect(copy.title).toBe('عربون العضو متأخر');
    expect(copy.message).toContain('Ada');
    expect(copy.message).toContain('2026-03-01');
    expect(copy.message).toMatch(/عربون|الحضور/);
  });

  it('localizes package installment overdue for Arabic', () => {
    const copy = localizeNotification({
      type: 'package_payment_overdue',
      title: 'Member installment overdue',
      message: 'ignored english',
      member: { name: 'Omar' },
      metadata: { kind: 'installments', dueAt: '2026-04-15' },
    }, tAr);

    expect(copy.title).toBe('قسط العضو متأخر');
    expect(copy.message).toContain('Omar');
    expect(copy.message).toContain('2026-04-15');
  });

  it('keeps English when locale is English', () => {
    const copy = localizeNotification({
      type: 'package_payment_overdue',
      title: 'Member deposit overdue',
      message: 'fallback',
      metadata: { kind: 'deposit', memberName: 'Ada', dueAt: '2026-03-01' },
    }, tEn);

    expect(copy.title).toBe('Member deposit overdue');
    expect(copy.message).toMatch(/Ada's package deposit was due 2026-03-01/);
  });

  it('localizes subscription_overdue title from metadata.kind', () => {
    const copy = localizeNotification({
      type: 'subscription_overdue',
      title: 'Subscription payment overdue',
      message: 'Subscription payment overdue',
      metadata: { kind: 'payment_overdue' },
    }, tAr);

    expect(copy.title).toBe('دفعة الاشتراك متأخرة');
  });

  it('localizes renewal reminder with daysLeft', () => {
    const copy = localizeNotification({
      type: 'subscription_reminder',
      title: 'Renewal in 7 days',
      message: 'Renewal in 7 days',
      metadata: { kind: 'payment_reminder', daysLeft: 7 },
    }, tAr);

    expect(copy.title).toBe('التجديد خلال 7 أيام');
  });
});
