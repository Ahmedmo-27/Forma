/** Subscription prompts shown in the tenant app: overdue payment, trial ending, caps nearly used. */
const DAY_MS = 24 * 60 * 60 * 1000;
const WARN_RATIO = 0.8;
// Branches are intentionally omitted: every gym has a Main location, multi-branch
// is plan-gated, and create-time guards already block over-quota adds. Surfacing
// branch caps here produced noisy dashboard banners even for gyms that never
// manage locations day-to-day.
const CAPS = [
  { key: 'members', limit: 'maxMembers', noun: 'members' },
  { key: 'staff', limit: 'maxStaff', noun: 'staff accounts' },
];

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

export function dismissKey(tenantId, kind) {
  return `ff_plan_banner:${tenantId}:${kind}:${todayKey()}`;
}

/** The single most urgent subscription message for this gym, or null. */
export function pickPlanNotice(tenant, now = new Date()) {
  if (!tenant || tenant.billing?.isLifetime) return null;

  const deposit = tenant.billing?.deposit;
  if (deposit && (deposit.status === 'overdue' || deposit.status === 'partial' || deposit.status === 'pending')) {
    const remaining = Number(deposit.remaining);
    const graceEndsAt = deposit.graceEndsAt ? new Date(deposit.graceEndsAt) : null;
    if (deposit.status === 'overdue') {
      return {
        kind: 'deposit_overdue',
        tone: 'danger',
        text: 'Your platform deposit is overdue. Sign-in will stay locked until the remaining balance is settled with Forma support.',
        cta: 'Contact support',
      };
    }
    return {
      kind: `deposit_${deposit.status}`,
      tone: graceEndsAt && graceEndsAt.getTime() - now.getTime() < 3 * DAY_MS ? 'danger' : 'warning',
      text: Number.isFinite(remaining) && remaining > 0
        ? `A platform deposit balance of ${remaining} remains. Settle it before ${graceEndsAt ? graceEndsAt.toLocaleDateString() : 'the due date'} to start/keep your subscription period.`
        : 'Your platform deposit still has an outstanding balance. Settle it with Forma support to activate the full subscription period.',
      cta: 'Contact support',
    };
  }

  if (tenant.status === 'past_due') {
    const graceEndsAt = tenant.dunning?.graceEndsAt ? new Date(tenant.dunning.graceEndsAt) : null;
    return {
      kind: 'past_due',
      tone: 'danger',
      text: graceEndsAt
        ? `Your subscription payment is overdue. The workspace will be suspended on ${graceEndsAt.toLocaleDateString()} unless payment is received.`
        : 'Your subscription payment is overdue. Contact Forma support to renew.',
      cta: 'Contact support',
    };
  }

  if (tenant.status === 'trial' && tenant.trialEndsAt) {
    const daysLeft = Math.ceil((new Date(tenant.trialEndsAt).getTime() - now.getTime()) / DAY_MS);
    if (daysLeft >= 0 && daysLeft <= 7) {
      return {
        kind: `trial_${daysLeft}`,
        tone: daysLeft <= 1 ? 'danger' : 'warning',
        text: daysLeft === 0
          ? 'Your free trial ends today. Contact Forma support to renew and keep access to your members and data.'
          : `Your free trial ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}. Contact Forma support to renew and keep access to your members and data.`,
        cta: 'Contact support',
      };
    }
  }

  const usage = tenant.usage || {};
  const limits = tenant.limits || tenant.effectiveLimits || {};
  let worst = null;
  for (const cap of CAPS) {
    const max = Number(limits[cap.limit]);
    const used = Number(usage[cap.key]) || 0;
    if (!Number.isFinite(max) || max <= 0) continue;
    const ratio = used / max;
    if (ratio >= WARN_RATIO && (!worst || ratio > worst.ratio)) worst = { ...cap, used, max, ratio };
  }
  if (!worst) return null;

  if (worst.used > worst.max) {
    return {
      kind: `cap_over_${worst.key}`,
      tone: 'danger',
      text: `You have ${worst.used} ${worst.noun} but your limit is ${worst.max}. Remove ${worst.used - worst.max} or contact platform support.`,
      cta: 'Contact support',
    };
  }
  if (worst.ratio >= 1) {
    return {
      kind: `cap_full_${worst.key}`,
      tone: 'danger',
      text: `You've reached the limit of ${worst.max} ${worst.noun}. Remove unused records or contact platform support.`,
      cta: 'Contact support',
    };
  }
  return {
    kind: `cap_near_${worst.key}_${worst.ratio >= 0.95 ? 95 : 80}`,
    tone: 'warning',
    text: `You are using ${worst.used} of ${worst.max} ${worst.noun} (${Math.round(worst.ratio * 100)}%). Contact platform support before you hit the limit.`,
    cta: 'Contact support',
  };
}
