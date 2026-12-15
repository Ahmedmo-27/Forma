import { describe as suite, expect, it } from 'vitest';
import { EXPECTED_KEYS } from '../../../Backend/src/tests/roles/expectedAccess.js';
import botSchemas from '../../../Backend/src/validation/botSchemas.js';
import AR from '../i18n/ar.js';
import { ALL_TENANT_ROLES } from '../tutorials/tutorial-data.js';
import { aiReply, aiRequest, ask, describe, needsAi, rejected, suggestionsFor } from './catalog.js';
import { PHRASES } from './phrases.js';

const ctxFor = (role) => ({ user: { role, access: EXPECTED_KEYS[role] }, hasFeature: () => true, hasSessions: true, today: '2026-12-15' });
const owner = ctxFor('Owner');

suite('bot: handing a message to the AI model', () => {
  it.each([
    'what is the weather', 'give me a promotion idea for Ramadan',
    'how much protein should I eat after training', 'tell me a joke', 'how do I get more members', 'best exercise for back pain', 'how old are you', 'who won the match yesterday',
    'اكتبلي رسالة لعضو بقاله شهر مجاش', '2olly nokta', 'عايز فكرة عرض لرمضان', 'should I raise my prices',
    'what is creatine', 'what should a beginner eat before the gym',
    'give me an instagram caption', 'how do I deal with an angry member', 'what is 15% of 2400',
  ])('asks it about "%s"', (text) => {
    for (const role of ALL_TENANT_ROLES) expect(needsAi(ask(text, ctxFor(role))), role).toBe(true);
  });

  it('never asks it a suggested question, small talk or a question it already knows', () => {
    for (const role of ALL_TENANT_ROLES) {
      for (const { question } of suggestionsFor(ctxFor(role))) {
        expect(needsAi(ask(question, ctxFor(role))), question).toBe(false);
        expect(needsAi(ask(AR[question], ctxFor(role))), AR[question]).toBe(false);
      }
    }
    for (const text of ['hi', 'شكرا', 'refund', 'how much did we make last week', 'revenue since monday']) {
      expect(needsAi(ask(text, owner)), text).toBe(false);
    }
  });

  it('keeps every written phrase local for every role, also when it is asked politely', () => {
    const leaked = [];
    const contexts = ALL_TENANT_ROLES.map((role) => [role, ctxFor(role)]);
    for (const text of Object.values(PHRASES).flatMap((byLanguage) => Object.values(byLanguage).flat())) {
      for (const [role, ctx] of contexts) {
        for (const asked of [text, `hi can you please tell me ${text}`]) if (needsAi(ask(asked, ctx))) leaked.push(`${role}: ${asked}`);
      }
    }
    expect(leaked).toEqual([]);
  }, 20000);

  it.each(['why are members leaving', 'who came today', 'what time is it', 'الساعة كام؟', 'how are you', 'are you a robot?', 'good night', 'yes', 'ok'])('answers "%s" itself', (text) => {
    expect(needsAi(ask(text, owner, [{ type: 'chat', question: 'a', text: 'b' }]))).toBe(false);
  });

  it('asks it after "none of these", once, without the entries that were refused', () => {
    const choices = ask('how to motivate my sales team', owner);
    expect(choices.type).toBe('choices');
    expect(needsAi(choices)).toBe(false);
    const reply = rejected(choices);
    expect(needsAi(reply)).toBe(true);
    expect(reply.question).toBe('how to motivate my sales team');
    const offered = aiRequest(reply.question, owner, [], reply.skip).entries.map(({ id }) => id);
    expect(choices.entries.some(({ id }) => offered.includes(id))).toBe(false);
    expect(rejected({ ...choices, unsure: false })).toEqual({ type: 'no' });
  });

  it('sends which question a number answer was for, never its numbers, and only entries the person may use', () => {
    const coach = ctxFor('Coach');
    const { history, entries } = aiRequest('shorter', coach, [
      { mine: true, text: 'revenue?' },
      { type: 'data', id: 'data.revenue', query: { period: { from: '2026-12-01', to: '2026-12-15' } }, data: { total: 987654 }, text: '987654' },
      { mine: true, text: 'by rep?' },
      { type: 'data', id: 'data.custom', query: { spec: { table: 'sales', measure: 'count', by: 'rep' }, period: { from: '2026-12-01', to: '2026-12-15' } }, data: { value: 987654, groups: [{ label: 'Mona', value: 987654 }] } },
      { mine: true, text: 'a slogan' },
      { type: 'chat', question: 'a slogan', text: 'Train hard.' },
    ]);
    expect(history).toEqual([
      { mine: true, text: 'revenue?' }, { mine: false, text: 'OPEN: data.revenue (2026-12-01 to 2026-12-15)' },
      { mine: true, text: 'by rep?' }, { mine: false, text: 'QUERY: {"table":"sales","measure":"count","by":"rep","from":"2026-12-01","to":"2026-12-15"}' },
      { mine: true, text: 'a slogan' }, { mine: false, text: 'Train hard.' },
    ]);
    expect(JSON.stringify(history)).not.toMatch(/987654|Mona/);
    expect(entries.length).toBeGreaterThan(10);
    expect(entries.every(({ id }) => describe(id, coach))).toBe(true);
    expect(entries.map(({ id }) => id)).not.toContain('data.revenue');
  });

  it('sends a request the server accepts, for every role', () => {
    const chat = Array.from({ length: 5 }, () => ({ type: 'chat', question: 'x'.repeat(200), text: 'y'.repeat(2000) }));
    for (const role of ALL_TENANT_ROLES) {
      const parsed = botSchemas.chatBody.safeParse(aiRequest('hey', ctxFor(role), chat));
      expect(parsed.error?.issues, role).toBeUndefined();
    }
  });

  it('turns a picked entry into the normal answer and keeps the dates typed', () => {
    const picked = aiReply({ id: 'data.revenue' }, ask('are we rich last week', owner), owner);
    expect(picked).toMatchObject({ type: 'data', id: 'data.revenue', query: { implied: false, period: { unit: 'week' } } });
    expect(aiReply({ id: 'data.revenue' }, { type: 'none', asked: { unread: true } }, owner).type).toBe('unread');
  });

  it('falls back to the built-in reply for nothing, or an entry the person may not use', () => {
    const guess = ask('should I raise my prices', owner);
    expect(aiReply({}, guess, owner)).toMatchObject({ type: 'choices', unsure: false });
    expect(aiReply({ id: 'data.revenue' }, { type: 'none' }, ctxFor('Coach')).type).toBe('none');
    expect(aiReply({ text: 'A supplement.' }, guess, owner)).toEqual({ type: 'chat', text: 'A supplement.' });
  });
});
