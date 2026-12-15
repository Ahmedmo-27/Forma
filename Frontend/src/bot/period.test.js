import { describe as suite, expect, it } from 'vitest';
import { parseAhead, parsePeriod, withDates } from './period.js';

const TUESDAY = '2026-12-15';
const dates = (text, today = TUESDAY, base) => {
  const { period } = parsePeriod(text, base);
  if (!period) return null;
  const { from, to, prevFrom, prevTo } = withDates(period, today);
  return [from, to, prevFrom, prevTo];
};

suite('bot: periods', () => {
  it.each([
    ['today', ['2026-12-15', '2026-12-15', '2026-12-14', '2026-12-14']],
    ['yesterday', ['2026-12-14', '2026-12-14', '2026-12-13', '2026-12-13']],
    ['this week', ['2026-12-14', '2026-12-15', '2026-12-07', '2026-12-08']],
    ['last week', ['2026-12-07', '2026-12-13', '2026-11-30', '2026-12-06']],
    ['the week before', ['2026-11-30', '2026-12-06', '2026-11-23', '2026-11-29']],
    ['this month', ['2026-12-01', '2026-12-15', '2026-11-01', '2026-11-15']],
    ['last month', ['2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31']],
    ['this year', ['2026-01-01', '2026-12-15', '2025-01-01', '2025-12-15']],
    ['in the last 7 days', ['2026-12-09', '2026-12-15', '2026-12-02', '2026-12-08']],
  ])('"%s"', (text, expected) => {
    expect(dates(text)).toEqual(expected);
  });

  it.each([
    ['today', ['النهارده', 'النهاردة', 'انهاردة', 'el naharda', 'enaharda']],
    ['yesterday', ['إمبارح', 'امبارح', 'embare7', 'mbare7']],
    ['this week', ['الأسبوع ده', 'هذا الأسبوع', 'el esbo3 da']],
    ['last week', ['الأسبوع اللي فات', 'الاسبوع الماضي', 'el esbo3 elly fat', 'el osbo3 el fat', 'past week']],
    ['this month', ['الشهر ده', 'el shahr da']],
    ['last month', ['والشهر اللي فات؟', 'الشهر الماضي', 'el shahr elly fat']],
    ['this year', ['السنة دي', 'el sana di']],
    ['the week before', ['الأسبوع اللي قبله', 'el esbo3 elly ablo', 'the week before last']],
    ['last 7 days', ['آخر 7 أيام', 'اخر ٧ ايام', 'آخر أسبوع', 'a5er 7 ayam', 'the past seven days']],
    ['last 14 days', ['آخر أسبوعين', 'last two weeks', 'الأسبوعين اللي فاتوا']],
  ])('reads "%s" in Arabic and Franco', (english, others) => {
    for (const text of others) expect(dates(text), text).toEqual(dates(english));
  });

  it('crosses month and year edges', () => {
    expect(dates('last month', '2027-01-05')).toEqual(['2026-12-01', '2026-12-31', '2026-11-01', '2026-11-30']);
    expect(dates('this week', '2027-01-01')).toEqual(['2026-12-28', '2027-01-01', '2026-12-21', '2026-12-25']);
    expect(dates('yesterday', '2027-01-01').slice(0, 2)).toEqual(['2026-12-31', '2026-12-31']);
    // February is shorter: the comparison stops at its end.
    expect(dates('this month', '2026-03-30')).toEqual(['2026-03-01', '2026-03-30', '2026-02-01', '2026-02-28']);
    expect(dates('this month', '2026-03-31').slice(2)).toEqual(['2026-02-01', '2026-02-28']);
    expect(dates('this month', '2028-02-29')).toEqual(['2028-02-01', '2028-02-29', '2028-01-01', '2028-01-31']);
    // Sunday still belongs to the week that began on Monday.
    expect(dates('this week', '2026-12-13').slice(0, 2)).toEqual(['2026-12-07', '2026-12-13']);
  });

  it('steps back from the period being discussed', () => {
    const { period } = parsePeriod('last week');
    expect(dates('and the week before?', TUESDAY, period)).toEqual(['2026-11-30', '2026-12-06', '2026-11-23', '2026-11-29']);
    expect(dates('واللي قبله؟', TUESDAY, period).slice(0, 2)).toEqual(['2026-11-30', '2026-12-06']);
    expect(dates('the one before that', TUESDAY, parsePeriod('last 7 days').period).slice(0, 2)).toEqual(['2026-12-02', '2026-12-08']);
    expect(dates('the one before')).toBeNull();
  });

  it('leaves the message without the period words', () => {
    expect(parsePeriod('How much did the gym make last week?').rest).toBe('how much did the gym make');
    expect(parsePeriod('الجيم عمل كام الشهر اللي فات؟').rest).toBe('الجيم عمل كام');
    for (const text of ['add a member', 'monthly target', 'الايام اللي فاتت', 'next month revenue', 'yom wa7ed', 'سعر اليوم الواحد']) {
      expect(parsePeriod(text).period, text).toBeNull();
    }
  });

  it.each([
    ['next 2 weeks', 14], ['in the next two weeks', 14], ['next week', 7], ['next month', 30], ['within 10 days', 10],
    ['الأسبوعين الجايين', 14], ['الاسبوع الجاي', 7], ['خلال 10 أيام', 10], ['el shahr el gay', 30], ['el esbo3 elly gay', 7], ['last week', null],
  ])('looks ahead: "%s" is %s days', (text, days) => {
    expect(parseAhead(text).days).toBe(days);
  });
});
