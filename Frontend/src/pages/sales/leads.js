/** Labels for the sales pipeline. Values match Backend/src/models/Lead.js. */
import { tr } from '../../i18n/translate';

export const LEAD_TYPES = {
  new_guest: tr('New guest'),
  renewal: tr('Renewal'),
  upgrade: tr('Upgrade'),
  pt_interest: tr('PT interest'),
  win_back: tr('Win-back'),
  referral: tr('Referral'),
};

export const STAGES = {
  new: { label: tr('New lead'), color: 'var(--sky)' },
  contacted: { label: tr('Contacted'), color: 'var(--navy)' },
  visit_booked: { label: tr('Visit or trial booked'), color: 'var(--amber)' },
  negotiating: { label: tr('Negotiating'), color: 'var(--amber)' },
  won: { label: tr('Won'), color: 'var(--green)' },
  lost: { label: tr('Lost'), color: 'var(--red)' },
};

export const LOST_REASONS = {
  price: tr('Price'),
  moved_away: tr('Moved away'),
  schedule: tr('Schedule doesn’t suit'),
  another_gym: tr('Joined another gym'),
  health: tr('Health'),
  other: tr('Other'),
};

export const OUTCOMES = {
  no_answer: tr('No answer'),
  call_back: tr('Call back later'),
  interested: tr('Interested'),
  not_interested: tr('Not interested'),
};

export const ACTIVITY_KINDS = { call: tr('Call'), visit: tr('Visit') };

export const isOpenStage = (stage) => stage !== 'won' && stage !== 'lost';
export const isLeadManager = (user) => ['Owner', 'General Manager', 'Sales Manager'].includes(user?.role);

/** Lead types a person can have: guests have nothing to renew. */
export const typesFor = (member) => Object.keys(LEAD_TYPES).filter((type) => (
  type === 'pt_interest' || ['new_guest', 'referral'].includes(type) === (member.status === 'guest')
));

/** Select options from one of the label maps above. */
export const optionsOf = (labels, t) => Object.entries(labels).map(([value, label]) => ({ value, label: t(label.label ?? label) }));

/** `days` after a YYYY-MM-DD day. */
export const addDays = (day, days) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** A YYYY-MM-DD day, shown without shifting it to another time zone. */
export const fmtDay = (fmtDate, day) => fmtDate(`${day}T12:00:00Z`, { timeZone: 'UTC', day: '2-digit', month: 'short' }, 'en-GB');
