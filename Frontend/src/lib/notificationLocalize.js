/**
 * Map known in-app notification types (+ metadata) to localized title/body.
 * English title/message on the notification remain the storage fallback.
 */

import { tr } from '../i18n/translate';

const SUBSCRIPTION_TITLE = {
  payment_overdue: tr('Subscription payment overdue'),
  account_suspended: tr('Subscription suspended'),
  trial_ending: tr('Trial ending soon'),
  payment_reminder: tr('Renewal reminder'),
  payment_rejected: tr('Payment rejected'),
};

/**
 * @param {object} n - notification row from the API
 * @param {(key: string, vars?: object) => string} t
 * @returns {{ title: string, message: string }}
 */
export function localizeNotification(n, t) {
  const title = n?.title || '';
  const message = n?.message || '';
  const meta = n?.metadata || {};
  const type = n?.type;

  if (type === 'coaching_measurement_logged') {
    const name = meta.memberName || n?.member?.name || '';
    return {
      title: t('New body measurement'),
      message: meta.weightKg != null
        ? t('{name} logged a body measurement ({weight} kg)', { name, weight: meta.weightKg })
        : t('{name} logged a body measurement', { name }),
    };
  }
  if (type === 'coaching_inactive_client') {
    const name = meta.memberName || n?.member?.name || '';
    return {
      title: t('Client inactive'),
      message: meta.lastActivity
        ? t('{name} has not logged a workout or meal for {count} days', { name, count: meta.days })
        : t('{name} has not logged a workout or meal yet', { name }),
    };
  }

  if (type === 'coaching_form_clip') {
    return {
      title: t('New form clip'),
      message: t('{name} sent a form clip. Watch it on their Plans tab.', { name: meta.memberName || n?.member?.name || '' }),
    };
  }

  if (type === 'pt_interest') {
    return {
      title: t('Interested in PT'),
      message: t('{name} asked about personal training in the app. Pick a coach for them.', { name: meta.memberName || n?.member?.name || '' }),
    };
  }

  if (type === 'lead_followups_due') {
    const names = (meta.names || []).join(t(', '));
    const more = meta.count - (meta.names || []).length;
    return {
      title: meta.afternoon ? t('Still waiting for a follow-up today') : t('Follow-ups due today'),
      message: !names
        ? t('Leads that need a follow-up today: {count}', { count: meta.count })
        : more > 0 ? t('{names} and {count} more', { names, count: more }) : names,
    };
  }

  if (type === 'package_payment_overdue') {
    const name = meta.memberName || n?.member?.name || '';
    const due = meta.dueAt || meta.settleBy || '';
    const dueLabel = due
      ? (typeof due === 'string' && due.length >= 10 ? String(due).slice(0, 10) : String(due))
      : '';
    if (meta.kind === 'installments') {
      return {
        title: t('Member installment overdue'),
        message: name
          ? t("{name}'s package installment was due {due}. Check-in is blocked until settled.", { name, due: dueLabel || '—' })
          : (message || t('Member installment overdue')),
      };
    }
    return {
      title: t('Member deposit overdue'),
      message: name
        ? t("{name}'s package deposit was due {due}. Check-in is blocked until settled.", { name, due: dueLabel || '—' })
        : (message || t('Member deposit overdue')),
    };
  }

  if (type === 'subscription_reminder' || type === 'subscription_overdue') {
    const kind = meta.kind;
    let localizedTitle = title;
    if (kind === 'payment_reminder' && meta.daysLeft != null) {
      const days = Number(meta.daysLeft);
      localizedTitle = days === 1
        ? t('Renewal in 1 day')
        : t('Renewal in {count} days', { count: days });
    } else if (kind && SUBSCRIPTION_TITLE[kind]) {
      localizedTitle = t(SUBSCRIPTION_TITLE[kind]);
    } else if (type === 'subscription_overdue') {
      localizedTitle = t('Subscription payment overdue');
    } else if (title) {
      localizedTitle = t(title);
    }
    // Body often mirrors email copy; translate when it matches a known key, else keep stored text.
    const localizedMessage = message ? t(message) : localizedTitle;
    return { title: localizedTitle, message: localizedMessage === message ? message : localizedMessage };
  }

  return { title, message };
}
