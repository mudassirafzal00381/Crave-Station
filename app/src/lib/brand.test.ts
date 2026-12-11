import { brandToRow, normalizeBrand, safeLogo } from './brand';
import { getBusinessDate } from './businessDate';

describe('brand', () => {
  it('reads a business_settings row (snake_case)', () => {
    const b = normalizeBrand({ name: 'Crave Station', currency_symbol: 'Rs', tax_percent: '16.00', business_day_cutoff_hour: 5, table_count: 12,
      theme: { primary: '#112233', accent: 'red' } });
    expect(b.name).toBe('Crave Station');
    expect(b.taxPercent).toBe(16);
    expect(b.tableCount).toBe(12);
    expect(b.theme.primary).toBe('#112233');
    expect(b.theme.accent).toBe('#F77F00'); // bad colour falls back
  });
  it('rejects unsafe logos and maps legacy asset paths', () => {
    expect(safeLogo('javascript:alert(1)', '/logo.svg')).toBe('/logo.svg');
    expect(safeLogo('https://cdn.example.com/a.png', '/logo.svg')).toBe('https://cdn.example.com/a.png');
    expect(safeLogo('assets/brand/logo.svg', '/x.svg')).toBe('/logo.svg');
    expect(safeLogo('../../etc/passwd', '/x.svg')).toBe('/x.svg');
  });
  it('out-of-range numbers fall back', () => {
    expect(normalizeBrand({ tax_percent: 150, business_day_cutoff_hour: 30 }).taxPercent).toBe(0);
  });
  it('toRow keeps only https logos (bundled logo = empty)', () => {
    expect(brandToRow(normalizeBrand({ name: 'A' })).logo_url).toBe('');
    expect(brandToRow(normalizeBrand({ name: 'A', logo_url: 'https://x.test/l.png' })).logo_url).toBe('https://x.test/l.png');
  });
});

describe('business date (Asia/Karachi, cutoff 05:00)', () => {
  it('02:00 PKT belongs to the previous day', () => {
    expect(getBusinessDate(new Date('2026-12-11T21:00:00Z'))).toBe('2026-12-11'); // 02:00 PKT on the 12th
  });
  it('05:00 PKT starts the new day', () => {
    expect(getBusinessDate(new Date('2026-12-12T00:00:00Z'))).toBe('2026-12-12'); // 05:00 PKT
  });
  it('the cutoff hour is configurable', () => {
    expect(getBusinessDate(new Date('2026-12-12T00:00:00Z'), 6)).toBe('2026-12-11');
  });
});
