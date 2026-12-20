import { BarDatum, barRows } from './bar-chart';

const format = (v: number) => `${v} ms`;

describe('barRows', () => {
  const data: BarDatum[] = [
    { label: '#1', value: 200, series: 0 },
    { label: '#2', value: 50, series: 1 },
    { label: '#3', value: null, series: 2 },
  ];

  it('scales bars to the longest one and marks missing data', () => {
    expect(barRows(data, format, 'lower').map((r) => [r.width, r.text])).toEqual([
      [100, '200 ms'],
      [25, '50 ms'],
      [null, '—'],
    ]);
  });

  it('marks the best value according to direction', () => {
    expect(barRows(data, format, 'lower').map((r) => r.best)).toEqual([false, true, false]);
    expect(barRows(data, format, 'higher').map((r) => r.best)).toEqual([true, false, false]);
    expect(barRows(data, format, 'none').some((r) => r.best)).toBe(false);
  });

  it('draws zero-width bars when every value is zero', () => {
    const zeros = barRows([{ label: 'a', value: 0, series: 0 }], format, 'lower');
    expect(zeros[0].width).toBe(0);
  });

  it('colours bars by configuration, or grey for neutral categories', () => {
    const rows = barRows([...data, { label: 'A', value: 1, series: -1 }], format, 'none');
    expect(rows.map((r) => r.color)).toEqual([
      'var(--series-1)',
      'var(--series-2)',
      'var(--series-3)',
      'var(--muted)',
    ]);
  });
});
