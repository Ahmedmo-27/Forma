import { describe as suite, expect, it } from 'vitest';
import { EXPECTED_KEYS } from '../../../Backend/src/tests/roles/expectedAccess.js';
import AR from '../i18n/ar.js';
import { canSeeRoute, guardForPath } from '../lib/canSeeRoute.js';
import { ALL_TENANT_ROLES } from '../tutorials/tutorial-data.js';
import { ask, CHIPS, describe, ENTRIES, QUESTIONS, suggestionsFor } from './catalog.js';
import { PHRASES } from './phrases.js';

const ctxFor = (role, hasFeature = () => true) => ({
  user: { role, access: EXPECTED_KEYS[role] },
  hasFeature,
  hasSessions: true,
  today: '2026-12-15',
});

/** The top answer, or the list of choices joined with "|". */
function reply(role, text) {
  const result = ask(text, ctxFor(role));
  return result.entries?.length ? result.entries.map((entry) => entry.id).join('|') : result.type;
}

suite('bot: asking for a page', () => {
  it.each([
    ['Receptionist', 'I need to add a member', 'add-member'],
    ['General Manager', 'how do I register a new member?', 'add-member'],
    ['Owner', 'عايز أضيف عضو جديد', 'add-member'],
    ['Owner', 'إضافة عضو', 'add-member'],
    ['Sales Manager', '3ayez add 3odw', 'add-member'],
    ['Sales', 'add a member', 'add-guest'],
    ['Sales', 'عضو جديد', 'add-guest'],
    ['Receptionist', 'how to freeze a member', 'member-freeze'],
    ['Receptionist', 'إزاي أعمل تجميد', 'member-freeze'],
    ['Accountant', 'ezay a3mel refund', 'refund-package'],
    ['Owner', 'how do i refund a package', 'refund-package'],
    ['Owner', 'create a new package', 'packages'],
    ['Owner', 'importing members from excel', 'import-members'],
    ['Owner', 'موظف جديد', 'create-staff'],
    ['Accountant', 'where are the contracts', 'contracts'],
    ['Coach', 'change my password', 'your-account'],
    ['Sales', 'who needs to renew?', 'page.expiring'],
    ['Coach', 'اعمل برنامج تمرين', 'page.pt-clients'],
    ['Owner', 'members', 'member-directory'],
  ])('%s: "%s" opens %s', (role, text, id) => {
    expect(reply(role, text)).toBe(id);
  });

  it.each(['what is the weather', 'zzz', '', '???', 'عايز'])('finds nothing for "%s"', (text) => {
    expect(reply('Owner', text)).toBe('none');
  });

  it.each([
    ['Owner', 'i wnat to ad a new membr', 'add-member'],
    ['Receptionist', 'frezee a memebr', 'member-freeze'],
    ['Owner', 'عايز اضيف عضوو جديد', 'add-member'],
  ])('%s: understands the typos in "%s"', (role, text, id) => {
    expect(reply(role, text)).toBe(id);
  });

  it.each([
    ['Receptionist', 'one of our guys is travelling for two months so he asked me to freeze it', 'member-freeze'],
    ['Accountant', 'the client was not happy at all yesterday and is asking for a refund', 'refund-package'],
  ])('%s: asks "do you mean" for a long message', (role, text, id) => {
    const result = ask(text, ctxFor(role));
    expect(result.type).toBe('choices');
    expect(result.entries.map((entry) => entry.id)).toContain(id);
  });

  it.each(['delete the gym', 'delete member'])('never answers "%s" as if it understood', (text) => {
    expect(ask(text, ctxFor('Owner')).type).not.toBe('answer');
  });

  it.each([
    ['yes', 'yes'], ['أيوه', 'yes'], ['no', 'no'], ['لا', 'no'],
    ['hi', 'hello'], ['Hello!', 'hello'], ['السلام عليكم', 'hello'], ['أهلاً', 'hello'], ['ahlan', 'hello'],
    ['thanks', 'thanks'], ['شكراً', 'thanks'], ['shokran', 'thanks'],
    ['what can you do?', 'help'], ['ساعدني', 'help'],
    ['hi, I need to add a member', 'add-member'],
  ])('chats: "%s" is %s', (text, expected) => {
    expect(reply('Owner', text)).toBe(expected);
  });

  it('says so when the person may not do it, instead of offering another page', () => {
    for (const text of ['add a member', 'إضافة عضو', 'add 3odw']) {
      for (const role of ['Coach', 'Accountant', 'Retail']) {
        expect(reply(role, text), `${role}: ${text}`).toBe('denied');
      }
    }
  });
});

suite('bot: catalog', () => {
  it('has phrases in all three languages for every entry, and none for unknown ids', () => {
    expect(Object.keys(PHRASES).sort()).toEqual(ENTRIES.map((entry) => entry.id).sort());
    for (const [id, { en, ar, franco }] of Object.entries(PHRASES)) {
      expect(Math.min(en.length, ar.length, franco.length), id).toBeGreaterThan(0);
    }
  });

  it('offers every entry when one of its own phrases is typed', () => {
    const missed = [];
    for (const [id, byLanguage] of Object.entries(PHRASES)) {
      const role = ALL_TENANT_ROLES.find((name) => describe(id, ctxFor(name)));
      expect(role, `${id} is not open to any role`).toBeTruthy();
      for (const text of Object.values(byLanguage).flat()) {
        if (!reply(role, text).split('|').includes(id)) missed.push(`${role}: "${text}" -> ${reply(role, text)}, not ${id}`);
      }
    }
    expect(missed).toEqual([]);
  });

  it('has an Arabic title for every entry', () => {
    expect(ENTRIES.filter((entry) => !AR[entry.title]).map((entry) => entry.title)).toEqual([]);
  });

  it('never offers a page the person cannot open', () => {
    for (const role of ALL_TENANT_ROLES) {
      for (const hasFeature of [() => true, () => false, (key) => key !== 'sales_crm']) {
        const ctx = ctxFor(role, hasFeature);
        for (const { id } of ENTRIES) {
          const route = describe(id, ctx)?.route;
          if (!route) continue;
          expect(guardForPath(route), route).toBeTruthy();
          expect(canSeeRoute(ctx.user, hasFeature, route), `${role}: ${id}`).toBe(true);
        }
      }
    }
  });

  it('suggests questions the role can use, and answers each one the same when it is typed', () => {
    for (const role of ALL_TENANT_ROLES) {
      const suggestions = suggestionsFor(ctxFor(role));
      expect(suggestions.map((item) => item.entry.id), role).toEqual(CHIPS[role]);
      for (const { entry, question } of suggestions) {
        expect(reply(role, question), `${role}: ${question}`).toBe(entry.id);
        expect(AR[question], question).toBeTruthy();
        expect(reply(role, AR[question]), `${role}: ${AR[question]}`).toBe(entry.id);
      }
    }
    expect(Object.keys(QUESTIONS).sort()).toEqual([...new Set(Object.values(CHIPS).flat())].sort());
  });
});
