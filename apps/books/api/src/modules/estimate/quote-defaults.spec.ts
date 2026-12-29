import { BUILT_IN_QUOTE_DEFAULTS, mergeQuoteDefaults } from './quote-defaults';

describe('mergeQuoteDefaults', () => {
  it('returns the built-in wording when nothing is stored', () => {
    expect(mergeQuoteDefaults(null)).toEqual(BUILT_IN_QUOTE_DEFAULTS);
    expect(mergeQuoteDefaults({})).toEqual(BUILT_IN_QUOTE_DEFAULTS);
  });

  it('uses stored values over the built-in ones', () => {
    const merged = mergeQuoteDefaults({ quoteDefaults: { netDays: 15, terms: 'Due in 15 days.' } });
    expect(merged.netDays).toBe(15);
    expect(merged.terms).toBe('Due in 15 days.');
    expect(merged.notes).toBe(BUILT_IN_QUOTE_DEFAULTS.notes);
  });

  it('ignores stored values of the wrong type', () => {
    const merged = mergeQuoteDefaults({ quoteDefaults: { netDays: '15', validDays: null } });
    expect(merged.netDays).toBe(BUILT_IN_QUOTE_DEFAULTS.netDays);
    expect(merged.validDays).toBe(BUILT_IN_QUOTE_DEFAULTS.validDays);
  });
});
