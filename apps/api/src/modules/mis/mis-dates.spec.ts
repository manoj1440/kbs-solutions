import { parseBankDate } from './mis-dates';

const iso = (text: string, formats = ['dd-MM-yyyy', 'dd/MM/yyyy HH:mm']) => parseBankDate(text, formats)?.toISOString() ?? null;

describe('parseBankDate (REQ-13 §13.8)', () => {
  it('reads text and Excel date cells as Indian time', () => {
    expect(iso('01-09-2026')).toBe('2026-08-31T18:30:00.000Z');
    expect(iso('2026-09-01T00:00:00.000Z')).toBe('2026-08-31T18:30:00.000Z'); // Excel date cell
    expect(iso('01/09/2026 10:15')).toBe('2026-09-01T04:45:00.000Z');
  });

  it('F-830: a date that does not exist is not read as another date', () => {
    for (const t of ['12/29/2026 10:00', '31-02-2026', '29-02-2027', '00-01-2026', '01/09/2026 25:00', '01/09/2026 10:75']) expect(iso(t)).toBeNull();
    expect(iso('29-02-2028')).toBe('2028-02-28T18:30:00.000Z');
  });
});
