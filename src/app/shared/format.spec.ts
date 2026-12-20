import {
  excerpt,
  formatCount,
  formatBytes,
  formatDateTime,
  formatExpiry,
  formatInteger,
  formatMs,
  formatTps,
} from './format';

const NBSP = '\u00a0';

describe('format', () => {
  it('formats sizes in decimal units like `ollama list`', () => {
    expect(formatBytes(5_225_388_164)).toBe('5,2 GB');
    expect(formatBytes(350_000_000)).toBe('350 MB');
  });

  it('groups thousands the Polish way', () => {
    expect(formatInteger(40960)).toBe(`40${NBSP}960`);
  });

  it('switches from milliseconds to seconds', () => {
    expect(formatMs(850)).toBe('850 ms');
    expect(formatMs(31_571.24)).toBe('31,6 s');
    expect(formatMs(undefined)).toBe('—');
  });

  it('formats tokens per second and handles missing values', () => {
    expect(formatTps(87.36)).toBe('87,4 tok/s');
    expect(formatTps(null)).toBe('—');
  });

  it('describes keep_alive expiry relative to now', () => {
    const now = Date.parse('2026-12-20T14:00:00Z');
    expect(formatExpiry('2026-12-20T14:05:00Z', now)).toBe('za 5 minut');
    expect(formatExpiry('2318-01-01T00:00:00Z', now)).toBe('bez limitu');
  });

  it('formats a date in the local time zone', () => {
    const local = new Date(2026, 11, 20, 17, 5).toISOString();
    expect(formatDateTime(local)).toBe('20 gru 2026, 17:05');
    expect(formatDateTime('nie data')).toBe('—');
  });

  it('shortens text to one line', () => {
    expect(excerpt('Ala\n  ma   kota', 20)).toBe('Ala ma kota');
    expect(excerpt('abcdefghij', 5)).toBe('abcd…');
  });

  it('picks the Polish plural form', () => {
    const forms = { one: 'wywołanie', few: 'wywołania', many: 'wywołań' };
    expect([1, 2, 5, 12, 22, 25].map((n) => formatCount(n, forms))).toEqual([
      '1 wywołanie',
      '2 wywołania',
      '5 wywołań',
      '12 wywołań',
      '22 wywołania',
      '25 wywołań',
    ]);
  });
});
