/**
 * PT clients and their plans: who needs attention, who has no plan, and one client's training.
 * Same shape as the entries in answers.js. Each one counts what its page counts. The API gives a Coach only their own clients.
 */
import { summarize } from '../lib/adherence.js';
import { tr } from '../i18n/translate.js';
import { canOpen } from './answers.js';
import { onlyNow } from './own.js';

const SHOWN = 10;
const DAYS = 14; // what the Adherence page opens with
// The Adherence page also opens with nutrition plans alone, the API does not.
const canFollow = (ctx) => ctx.hasFeature('coaching_workouts') && canOpen('/coach/adherence')(ctx);
/** A Coach's clients are all their own, so naming the coach says nothing. */
const coachOf = (name, { user }) => (user.role === 'Coach' ? null : name || null);
const label = ({ name, coach }) => [name, coach].filter(Boolean).join(' · ');
/** Whole numbers, like the coaching pages. */
const percent = (ratio, f) => f.percent(Math.round(ratio * 100) / 100);
const shared = (shown, total, f) => [
  total > shown && f.t(tr('Showing {n} of {total}.'), { n: f.num(shown), total: f.num(total) }),
  f.oneBranch && f.t(tr('PT clients have no branch, so every branch is counted.')),
];

// ── Who needs attention ──────────────────────────────────────────────────────

const FLAGS = { no_logs_4d: tr('No logs for 4+ days'), low_adherence_14d: tr('Under 50% in 14 days'), weight_against_goal: tr('Weight off goal') };

async function fetchAdherence(api, _query, ctx) {
  const { data: { rows } } = await api.getAdherenceSummary({ days: DAYS });
  const { clients, flagged, workout, nutrition } = summarize(rows);
  return { clients, flagged, workout, nutrition, rows: rows.filter(({ flags }) => flags.length).slice(0, SHOWN).map(({ name, coach, flags }) => ({ name, coach: coachOf(coach?.name, ctx), flags })) };
}

function replyAdherence({ clients, flagged, workout, nutrition, rows }, query, f) {
  const { t, num } = f;
  const vars = { count: num(flagged), total: num(clients) };
  let text = t(tr('There are no PT clients to follow yet.'));
  if (flagged) text = t(tr('PT clients who need attention: {count} of {total}.'), vars);
  else if (clients) text = t(tr('None of the {total} PT clients needs attention.'), vars);
  return {
    text,
    rows: rows.map((row) => ({ label: label(row), value: row.flags.map((flag) => t(FLAGS[flag])).join(t(', ')) })),
    notes: [
      workout != null && t(tr('On average they finished {percent} of their workout days in the last 14 days.'), { percent: percent(workout, f) }),
      nutrition != null && t(tr('On average they ticked {percent} of their meals in the last 14 days.'), { percent: percent(nutrition, f) }),
      clients > 0 && t(tr('This is only what clients tick in the app. Someone who trains without ticking it shows here too.')),
      ...shared(rows.length, flagged, f),
      onlyNow(query, f),
    ],
  };
}

// ── No plan yet ──────────────────────────────────────────────────────────────

async function fetchNoPlan(api, _query, ctx) {
  const { data: { clients, total, counts } } = await api.getCoachingClients({ status: 'active', flag: 'no_plan', limit: SHOWN });
  // The card on the page adds people whose PT ended in the last 60 days.
  return { total, ended: Math.max(0, (counts.no_plan || 0) - total), rows: clients.map(({ name, coachName, pt }) => ({ name, coach: coachOf(coachName, ctx), ends: pt?.endDate })) };
}

function replyNoPlan({ total, ended, rows }, query, f) {
  const { t } = f;
  return {
    text: total ? t(tr('Active PT clients with no plan: {count}.'), { count: f.num(total) }) : t(tr('Every active PT client has a plan.')),
    rows: rows.map((row) => ({ label: label(row), value: row.ends ? t(tr('PT ends {date}'), { date: f.day(row.ends) }) : '' })),
    notes: [
      t(tr('No plan means no workout plan and no nutrition plan, not even a draft.')),
      ended > 0 && t(tr('{count} more have no plan, but their PT has already ended.'), { count: f.num(ended) }),
      ...shared(rows.length, total, f),
      onlyNow(query, f),
    ],
  };
}

// ── One client ───────────────────────────────────────────────────────────────

const TRAINING_DAYS = 90; // the longest the API looks back

/** "When did Ahmed last train". person.js finds who is meant and shows this in place of the membership card. */
export const TRAINING = {
  title: tr('Client training'),
  allowed: canFollow,
  async fetch(api, member) {
    try {
      const { data: { metrics, workouts: [last] } } = await api.getMemberAdherence(member._id, TRAINING_DAYS);
      const { workout, nutrition, weight } = metrics;
      return {
        last: last && { date: last.date, name: last.dayName || last.planTitle, done: last.setsDone, total: last.setsTotal },
        workout: workout.hasPlan && { done: workout.completedDays, planned: workout.scheduledDays },
        meals: nutrition.adherencePct,
        weight: weight.count ? { now: weight.last, change: weight.deltaKg, since: weight.count > 1 ? weight.points[0].date : null } : null,
      };
    } catch (error) {
      if (error?.response?.status === 403) return { refused: true };
      throw error;
    }
  },
  reply({ refused, last, workout, meals, weight }, name, f) {
    const { t, num } = f;
    if (refused) return { text: t(tr('{name} is not one of your clients, so I can’t show their training.'), { name }) };
    const kg = (value) => t(tr('{n} kg'), { n: num(value) });
    const sets = last && (last.total ? t(tr('{done} of {total} sets'), { done: num(last.done), total: num(last.total) }) : t(tr('{done} sets'), { done: num(last.done) }));
    let change = '';
    if (weight?.since) {
      const vars = { change: kg(Math.abs(weight.change)), date: f.date(weight.since) };
      if (!weight.change) change = t(tr('Same as on {date}'), vars);
      else change = weight.change > 0 ? t(tr('{change} more than on {date}'), vars) : t(tr('{change} less than on {date}'), vars);
    }
    return {
      rows: [
        { label: t(tr('Last workout')), value: last ? f.date(last.date) : t(tr('Nothing recorded')), detail: last ? [sets, last.name].filter(Boolean).join(t(', ')) : '' },
        { label: t(tr('Workout days finished')), value: workout ? t(tr('{done} of {total} days'), { done: num(workout.done), total: num(workout.planned) }) : t(tr('No workout plan')) },
        meals != null && { label: t(tr('Meals ticked')), value: percent(meals, f) },
        { label: t(tr('Weight')), value: weight ? kg(weight.now) : t(tr('Nothing recorded')), detail: change },
      ].filter(Boolean),
      notes: [t(tr('This is the last 90 days, from what was recorded in Forma. Workouts and meals count when the client ticks them in the app.'))],
    };
  },
};

export const COACHING = [
  { id: 'data.adherence', title: tr('Clients who need attention'), route: '/coach/adherence', allowed: canFollow, fetch: fetchAdherence, reply: replyAdherence, next: ['data.no-plan'] },
  { id: 'data.no-plan', title: tr('Clients without a plan'), route: '/coach/clients', allowed: canOpen('/coach/clients'), fetch: fetchNoPlan, reply: replyNoPlan, next: ['data.adherence'] },
];
