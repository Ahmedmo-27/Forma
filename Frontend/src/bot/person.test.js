import { describe as suite, expect, it } from 'vitest';
import { EXPECTED_KEYS } from '../../../Backend/src/tests/roles/expectedAccess.js';
import AR from '../i18n/ar.js';
import { createFormat } from './answers.js';
import { aiRequest, ask, fetchAnswer, QUESTIONS, renderAnswer } from './catalog.js';
import { factsOf } from './person.js';
import { PHRASES } from './phrases.js';

const today = '2026-12-16';
const now = new Date(`${today}T12:00:00Z`);
const ctxFor = (role, hasFeature = () => true) => ({ user: { role, access: EXPECTED_KEYS[role] }, hasFeature, hasSessions: true, today });
const desk = ctxFor('Receptionist');
const who = (text, ctx = desk, messages = []) => {
  const { id, query } = ask(text, ctx, messages);
  return id === 'data.person' ? query.person.term : null;
};

const sub = (over = {}) => ({ startDate: '2026-11-01', endDate: '2027-01-05T10:00:00Z', subscriptionStatus: 'active', packageSnapshot: { name: 'Gold' }, ...over });
const member = (over = {}) => ({ _id: 'x1', name: 'Ahmed Hassan', memberId: 105, systemId: 12, status: 'active', subscriptions: [sub()], ...over });
const facts = (over, profile = {}) => factsOf({ member: member(over), ...profile }, () => true, now);

/** searchMembersQuick over a list, with the API's own rules: text as typed, IDs by number. */
const apiFor = (people) => {
  const calls = [];
  return {
    calls,
    searchMembersQuick: async (text, { field, limit = 8 }) => {
      calls.push([text, field]);
      const number = Number(text.replace(/\D/g, ''));
      const found = people.filter((person) => (field === 'id' ? [person.memberId, person.systemId].includes(number) : person.name.toLowerCase().includes(text.toLowerCase())));
      return { data: { members: found.slice(0, limit), count: found.length } };
    },
    getMemberProfile: async (id) => ({ data: { member: people.find((person) => person._id === id), checkIns: [], stats: {} } }),
  };
};

/** Asks, fetches and renders like the panel. */
async function look(text, people, { ctx = desk, messages = [], lang = 'en' } = {}) {
  const reply = ask(text, ctx, messages);
  const api = apiFor(people);
  reply.data = await fetchAnswer(reply, api, ctx);
  return { ...reply, calls: api.calls, ...renderAnswer(reply, ctx, createFormat({ lang, today })) };
}

suite('bot: whose membership is asked about', () => {
  it.each([
    ['when does Ahmed’s membership end?', 'Ahmed'],
    ["when does ahmed hassan's membership end", 'ahmed hassan'],
    ['when does mohamed membrship expire', 'mohamed'],
    ['how many sessions does Hana Farid have left', 'Hana Farid'],
    ['does Omar owe anything?', 'Omar'],
    ['is sara active', 'sara'],
    ['when did Mahmoud last visit', 'Mahmoud'],
    ['did ahmed come today', 'ahmed'],
    ['find ahmed el sayed', 'ahmed el sayed'],
    ['who is Mina George', 'Mina George'],
    ['member Ahmed', 'Ahmed'],
    ['M105', 'M105'],
    ['member 105', '105'],
    ['when does M105 expire', 'M105'],
    ['S12 status', 'S12'],
    ['01001234567', '01001234567'],
    ['find +20 100 123 4567', '+201001234567'],
    ['اشتراك احمد بيخلص امتى؟', 'احمد'],
    ['احمد حسن عليه فلوس؟', 'احمد حسن'],
    ['هل على احمد فلوس', 'احمد'],
    ['اشتراك علي بيخلص امتي', 'علي'],
    ['علي محمد اشتراكه خلص', 'علي محمد'],
    ['اشتراك آية بيخلص امتي', 'آية'],
    ['فاضل لأحمد كام حصة', 'لأحمد'],
    ['اخر مره ساره جت امتي', 'ساره'],
    ['عضو رقم ١٠٥', '105'],
    ['دور علي مينا', 'مينا'],
    ['eshterak ahmed bey5las emta', 'ahmed'],
    ['fadel kam 7essa le hana', 'hana'],
  ])('"%s" is about %s', (text, name) => expect(who(text)).toBe(name));

  it('reads names that look like a typo of a word the bot knows', () => {
    const names = 'Mohamed Adam Mark Shahd Emad Salma Nour Karim Marwan Habiba احمد فريد حسام مينا محمود نادر جمال اسلام ملك سيف'.split(' ');
    for (const name of names) expect([name, who(/[a-z]/i.test(name) ? `when does ${name} membership end` : `اشتراك ${name} بيخلص امتي`)]).toEqual([name, name]);
  });

  it.each([
    'who expired this month', 'who is expiring soon', 'who owes money', 'مين عليه فلوس', 'مين اشتراكه خلص', 'classes on friday', 'check-ins on 5 Dec', 'how much did we make in november',
    'add member Ahmed', 'how do I freeze Ahmed', 'freeze M105', 'renew ahmed', 'write a message to Ahmed whose membership expired', 'ضيف عضو احمد', 'جمد اشتراك احمد',
    'how many times did ahmed come last month', 'ahmed check-ins this month', 'how much did Ahmed sell', 'which members came today', 'expired members', 'active members',
    'exercises for left shoulder pain', 'left shoulder pain', 'active recovery ideas', 'how to improve balance', 'member engagement ideas', 'find the best protein', 'who is working today',
    'what is the weather today', 'gold package', 'sales in 2025', '5-11-2025', 'hello', 'شكرا', 'حاله الجو',
  ])('"%s" is not', (text) => expect(who(text, ctxFor('Owner'))).toBe(null));

  it('leaves every question the bot already answers alone', () => {
    const known = [...Object.values(QUESTIONS).flatMap((text) => [text, AR[text]]), ...Object.values(PHRASES).flatMap((lists) => Object.values(lists).flat())];
    expect(known.filter((text) => text && who(text, ctxFor('Owner')))).toEqual([]);
  });

  it('goes on about the same person, or the next one', () => {
    const messages = [{ mine: true, text: 'x' }, { type: 'data', id: 'data.person', query: { person: { field: 'name', term: 'Ahmed' } }, data: { person: {} } }];
    expect(who('does he owe money', desk, messages)).toBe('Ahmed');
    expect(who('هو عليه فلوس', desk, messages)).toBe('Ahmed');
    expect(who('what about sara', desk, messages)).toBe('sara');
    expect(who('who owes money', desk, messages)).toBe(null);
    expect(who('and last month?', desk, messages)).toBe(null);
    messages[1].data = { count: 0 };
    expect(who('ahmed hassan', desk, messages)).toBe('ahmed hassan');
    expect(who('105', desk, messages)).toBe('105');
  });

  it('follows the profile page, which Retail does not have', () => {
    for (const role of ['Owner', 'General Manager', 'Sales Manager', 'Sales', 'Receptionist', 'Head Coach', 'Coach', 'Accountant']) expect([role, ask('M105', ctxFor(role)).type]).toEqual([role, 'data']);
    expect(ask('M105', ctxFor('Retail'))).toMatchObject({ type: 'denied', title: 'Member lookup' });
  });

  it('never sends the AI model who was looked up', () => {
    const messages = [{ mine: true, text: 'when does Ahmed’s membership end' }, { ...ask('M105', desk), data: {} }];
    expect(aiRequest('and by package?', desk, messages).history).toEqual([]);
    expect(aiRequest('x', desk).entries.some(({ id }) => id === 'data.person')).toBe(false);
  });
});

suite('bot: finding them', () => {
  const people = [member(), member({ _id: 'x2', name: 'أحمد محمد علي', memberId: 12, systemId: 300 }), member({ _id: 'x3', name: 'Ahmed Samir', memberId: null, systemId: 105, status: 'guest', subscriptions: [] })];

  it('tells a member ID from a system ID', async () => {
    expect((await look('M105', people)).text).toBe('Ahmed Hassan (M105)');
    expect((await look('member 105', people)).text).toBe('Ahmed Hassan (M105)');
    expect((await look('S105', people)).text).toBe('Ahmed Samir (S105)');
    expect((await look('M300', people)).rows).toEqual([]);
  });

  it('finds other spellings and missing middle names', async () => {
    for (const text of ['اشتراك احمد بيخلص امتي', 'فاضل لأحمد كام حصة', 'اشتراك احمد علي بيخلص امتي']) expect([text, (await look(text, people)).text]).toEqual([text, 'أحمد محمد علي (M12)']);
  });

  it('does not let one spelling hide the other', async () => {
    const both = [...people, member({ _id: 'x4', name: 'احمد سمير', memberId: 40, systemId: 41 })];
    expect((await look('اشتراك احمد بيخلص امتي', both)).chips).toEqual(['M40', 'M12']);
    expect((await look('اشتراك احمد سمير بيخلص امتي', both)).text).toBe('احمد سمير (M40)');
  });

  it('asks which one, and takes the ID as the answer', async () => {
    const reply = await look('when does ahmed’s membership end', people);
    expect(reply.text).toBe('2 people match “ahmed”. Which one?');
    expect(reply.chips).toEqual(['M105', 'S105']);
    expect(who(reply.chips[1])).toBe('S105');
  });

  it('says so when nobody fits', async () => {
    expect((await look('is zzyzx active', people)).text).toContain('“zzyzx”');
  });
});

suite('bot: what it says about them', () => {
  const rows = (over, profile) => Object.fromEntries(renderAnswer({ id: 'data.person', query: { person: { term: 'x' } }, data: { count: 1, person: facts(over, profile) } }, desk, createFormat({ lang: 'en', today })).rows.map((row) => [row.label, [row.value, row.detail].filter(Boolean).join(' | ')]));

  it('status, end date, sessions, money owed and last visit', () => {
    expect(rows({
      isBlocked: true,
      PT_sessions: 10,
      used_PT_sessions: 4,
      PT_sessions_expDate: '2026-12-01',
      subscriptions: [
        sub({ endDate: '2026-10-01', packageSnapshot: { name: 'Old' } }),
        sub({ sessionsUsed: 3, packageSnapshot: { name: 'Gold', accessType: 'sessions', sessionLimit: 12 }, paymentPlan: { mode: 'installments', status: 'overdue', balanceDue: 750 } }),
        sub({ startDate: '2027-01-05', endDate: '2027-02-05', sessionCreditsUsed: 2, packageSnapshot: { name: 'Yoga', opensSessionIds: ['a'], sessionCredits: 8 }, paymentPlan: { mode: 'deposit', status: 'settled', balanceDue: 99 } }),
      ],
    }, { checkIns: [{ createdAt: '2025-03-04T10:00:00Z' }], ptSessions: [{ createdAt: '2026-12-10T10:00:00Z' }] })).toEqual({
      Status: 'Active, Blocked',
      Gold: 'Ends 5 Jan 2027 | 9 of 12 sessions left',
      Yoga: 'Ends 5 Feb 2027 | Starts 5 Jan 2027, 6 of 8 classes left',
      'PT sessions': '6 of 10 sessions left | Ended 1 Dec 2026',
      'Still to pay': '750 EGP',
      'Last visit': '10 Dec, 12:00',
    });
  });

  it('the last package once everything is over, but not a refunded one', () => {
    expect(rows({ status: 'expired', subscriptions: [sub({ endDate: '2026-12-02T10:00:00Z' }), sub({ refunded: true, packageSnapshot: { name: 'Back' } })] })).toMatchObject({ Status: 'Expired', Gold: 'Ended 2 Dec 2026', 'Still to pay': 'Nothing', 'Last visit': 'None recorded' });
    expect(rows({ subscriptions: [sub({ subscriptionStatus: 'completed' })] }).Gold).toBe('All sessions used');
    expect(rows({ status: 'guest', subscriptions: [] })).toMatchObject({ Status: 'Guest', Package: 'None' });
    expect(rows({}, { stats: { totalCheckIns: 3 } })['Last visit']).toBe('A long time ago');
  });

  it('counts an open-gym drop-in as a visit, but not a note', () => {
    const userlog = [{ type: 'other', text: 'Open gym drop-in · 100 · cash', createdAt: '2026-12-11T10:00:00Z' }, { type: 'other', text: 'Package assigned', createdAt: '2026-12-15T10:00:00Z' }];
    expect(rows({ userlog }, { checkIns: [{ createdAt: '2026-12-02T10:00:00Z' }] })['Last visit']).toBe('11 Dec, 12:00');
  });

  it('only what the plan has, and no phone number or ID', () => {
    const bare = factsOf({ member: member({ phones: '01001234567', nationalId: '299', PT_sessions: 3 }) }, () => false, now);
    expect(bare).toMatchObject({ packages: null, pt: null, owes: null, lastVisit: undefined });
    expect(JSON.stringify(facts({ phones: '01001234567', nationalId: '299' }))).not.toMatch(/0100|299/);
  });

  it('is fully translated', async () => {
    const reply = await look('M105', [member({ PT_sessions: 2 })], { lang: 'ar' });
    expect(reply.rows.map(({ label, value }) => `${label} ${value}`).join(' ').replace('Gold', '')).not.toMatch(/[a-z]{3}/i);
  });
});

suite('bot: how one client is training', () => {
  const coach = ctxFor('Coach');
  const people = [member(), member({ _id: 'x3', name: 'Ahmed Samir', memberId: 7, systemId: 8 })];
  const detail = (over = {}) => ({ metrics: { workout: { hasPlan: true, scheduledDays: 12, completedDays: 8 }, nutrition: { adherencePct: 0.7 }, weight: { count: 2, last: 82, deltaKg: -3, points: [{ date: '2026-11-01' }, { date: '2026-12-10' }] } }, workouts: [{ date: '2026-12-14', dayName: 'Push', setsDone: 14, setsTotal: 16 }], ...over });
  const training = async (text, getMemberAdherence, lang = 'en') => {
    const reply = ask(text, coach);
    const api = { ...apiFor(people), getMemberAdherence };
    reply.data = await fetchAnswer(reply, api, coach);
    return renderAnswer(reply, coach, createFormat({ lang, today }));
  };

  it.each([
    ['Ahmed’s last workout', 'Ahmed'], ['when did ahmed last train', 'ahmed'], ['did Sara train this week', 'Sara'], ['how much weight did Omar lose this month', 'Omar'], ['how is Mina George progressing', 'Mina George'], ["sara's inbody", 'sara'],
    ['progress of hana', 'hana'], ['how many times did Ahmed train this month', 'Ahmed'], ['M105 progress', 'M105'], ['اخر تمرين لأحمد', 'لأحمد'], ['احمد اتمرن امتي اخر مره', 'احمد'], ['ساره خست كام', 'ساره'], ['وزن علي كام', 'علي'], ['تقدم مينا', 'مينا'], ['ahmed etmaran emta', 'ahmed'],
  ])('"%s" is about %s', (text, term) => expect(ask(text, coach)).toMatchObject({ id: 'data.person', query: { person: { term, training: true } } }));

  it.each(['how to lose weight', 'best workout for chest', 'workout for chest', 'weight loss tips', 'protein weight gain', 'who trained today', 'make a workout for Ahmed', 'progress', 'weight training', 'today’s workout', 'women’s workout', 'تمرين صدر', 'ازاي اخس', 'وزن مثالي', 'اخر تمرين', 'تمرين للكتف'])('"%s" is not', (text) => expect(who(text, coach)).toBe(null));

  it.each(['how many training sessions does Ahmed have left', 'Ahmed’s training sessions left', 'فاضل لأحمد كام حصة تمرين', 'does Ahmed owe money for training'])('"%s" is about what they bought', (text) => {
    for (const ctx of [desk, coach]) {
      const { type, query } = ask(text, ctx);
      expect([type, query.person.training]).toEqual(['data', undefined]);
    }
  });

  it('shows the last workout, days finished, meals and weight', async () => {
    const reply = await training('M105 progress', async () => ({ data: detail() }));
    expect(reply).toMatchObject({ text: 'Ahmed Hassan (M105)', route: '/members/12?tab=plans' });
    expect(reply.rows).toEqual([
      { label: 'Last workout', value: 'Mon 14 Dec', detail: '14 of 16 sets, Push' },
      { label: 'Workout days finished', value: '8 of 12 days' },
      { label: 'Meals ticked', value: '70%' },
      { label: 'Weight', value: '82 kg', detail: '3 kg less than on Sun 1 Nov' },
      { label: 'Last visit', value: 'None recorded' },
    ]);
    const empty = await training('M105 progress', async () => ({ data: detail({ workouts: [], metrics: { workout: { hasPlan: false }, nutrition: { adherencePct: null }, weight: { count: 0 } } }) }));
    expect(empty.rows.map(({ value }) => value)).toEqual(['Nothing recorded', 'No workout plan', 'Nothing recorded', 'None recorded']);
    const arabic = await training('M105 progress', async () => ({ data: detail({ workouts: [{ date: '2026-12-14', dayName: '', planTitle: '', setsDone: 3, setsTotal: null }] }) }), 'ar');
    expect(JSON.stringify([arabic.rows.map(({ label, value, detail: more }) => [label, value, more || '']), arabic.notes])).not.toMatch(/[a-z]{3}/i);
  });

  it('says so when they are another coach’s client', async () => {
    const no = (status) => () => Promise.reject(Object.assign(new Error('no'), { response: { status } }));
    expect(await training('M105 progress', no(403))).toMatchObject({ text: 'Ahmed Hassan is not one of your clients, so I can’t show their training.', rows: [] });
    await expect(training('M105 progress', no(500))).rejects.toThrow();
  });

  it('is only for people who can follow clients', () => {
    for (const role of ['Coach', 'Head Coach', 'Owner', 'General Manager']) expect([role, ask('M105 progress', ctxFor(role)).type]).toEqual([role, 'data']);
    for (const role of ['Receptionist', 'Sales', 'Sales Manager', 'Accountant', 'Retail']) expect([role, ask('M105 progress', ctxFor(role))]).toMatchObject([role, { type: 'denied' }]);
    expect(ask('M105 progress', ctxFor('Owner', (key) => key !== 'coaching_workouts')).type).toBe('denied');
  });

  it('stays on training for the next person, and goes back to the membership when asked', () => {
    const after = (found) => [{ mine: true, text: 'x' }, { type: 'data', id: 'data.person', query: { person: { field: 'name', term: 'Ahmed', training: true } }, data: found ? { person: {} } : { count: 2 } }];
    const asked = (text, found = true) => ask(text, coach, after(found)).query?.person;
    expect(asked('what about sara')).toEqual({ field: 'name', term: 'sara', training: true });
    expect(asked('M105', false)).toEqual({ field: 'id', term: 'M105', training: true });
    expect(asked('how much weight did he lose')).toEqual({ field: 'name', term: 'Ahmed', training: true });
    expect(asked('does he owe money')).toEqual({ field: 'name', term: 'Ahmed' });
  });
});

suite('bot: one person’s birthday', () => {
  it.each([['when is Ahmed’s birthday', 'Ahmed'], ['how old is Sara', 'Sara'], ['birthday of Omar', 'Omar'], ['عيد ميلاد احمد امتي', 'احمد'], ['ساره عندها كام سنه', 'ساره'], ['3eed milad ahmed emta', 'ahmed']])('"%s" is about %s', (text, term) => expect(who(text)).toBe(term));
  it.each(['birthday party ideas', 'how old is the gym', 'whose birthday is it', 'مين عيد ميلاده النهارده', 'happy birthday'])('"%s" is not', (text) => expect(who(text)).toBe(null));
  it('shows the birthdate on the card, on the day that was typed in', async () => {
    const reply = await look('when is Ahmed’s birthday', [member({ birthdate: '1995-03-05T00:00:00.000Z' })]);
    expect(reply.rows).toContainEqual({ label: 'Birthdate', value: '5 Mar 1995' });
  });
});
