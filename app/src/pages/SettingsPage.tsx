// Business & brand settings (owner / manager). Saved to business_settings
// for every device; the database writes each change to audit_log (0005).
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { saveBrandRow } from '../data/api';
import { brandToRow, normalizeBrand, type Brand } from '../lib/brand';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { toast, toastError } from '../ui/toast';

export default function SettingsPage() {
  const brand = useBrand();
  const qc = useQueryClient();
  const [f, setF] = useState<Brand>(brand);
  const [err, setErr] = useState('');
  const save = useMutation({
    mutationFn: () => saveBrandRow(brandToRow(f)),
    onSuccess: () => { toast('Business settings saved ✓'); void qc.invalidateQueries({ queryKey: ['brand'] }); },
    onError: toastError,
  });
  const text = (k: keyof Brand, label: string, max: number) => (
    <Field label={label}><Input value={String(f[k] ?? '')} maxLength={max} onChange={e => setF({ ...f, [k]: e.target.value })} /></Field>
  );
  const number = (k: keyof Brand, label: string, lo: number, hi: number) => (
    <Field label={label}><Input type="number" min={lo} max={hi} value={String(f[k])} onChange={e => setF({ ...f, [k]: e.target.value === '' ? '' : Number(e.target.value) } as Brand)} /></Field>
  );
  const submit = () => {
    setErr('');
    if (!f.name.trim()) return setErr('Business name is required.');
    if (!/^[A-Z]{3}$/.test(f.currency)) return setErr('Currency code must be 3 capital letters (e.g. PKR).');
    for (const [k, lo, hi] of [['taxPercent', 0, 100], ['serviceChargePercent', 0, 100], ['businessDayCutoffHour', 0, 23], ['tableCount', 0, 200]] as const) {
      const v = Number(f[k]);
      if (!Number.isFinite(v) || v < lo || v > hi) return setErr(`${k} must be between ${lo} and ${hi}.`);
    }
    if (f.logo && !f.logo.startsWith('/') && !f.logo.startsWith('https://')) return setErr('Logo must be an https:// link (or empty for the bundled logo).');
    save.mutate();
  };
  const preview = normalizeBrand(f as unknown as Record<string, unknown>, brand);
  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <h1>Business & brand</h1>
      <p className="muted">Shown on every screen, receipt and kitchen ticket, on all devices.</p>
      <div className="card grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
        {text('name', 'Business name', 80)}
        {text('tagline', 'Tagline', 120)}
        {text('address', 'Address', 200)}
        {text('phone', 'Phone', 60)}
        {text('currency', 'Currency code', 3)}
        {text('currencySymbol', 'Currency symbol', 5)}
        {number('taxPercent', 'Tax %', 0, 100)}
        {number('serviceChargePercent', 'Service charge %', 0, 100)}
        {number('businessDayCutoffHour', 'Business day starts at (hour)', 0, 23)}
        {number('tableCount', 'Number of dine-in tables', 0, 200)}
        {text('timezone', 'Timezone', 60)}
        <Field label="Logo URL (https://…, empty = bundled)">
          <Input value={f.logo.startsWith('https://') ? f.logo : ''} onChange={e => setF({ ...f, logo: e.target.value || '/logo.svg' })} />
        </Field>
        {text('receiptFooter', 'Receipt footer', 300)}
        <Field label="Primary colour"><Input type="color" value={f.theme.primary} onChange={e => setF({ ...f, theme: { ...f.theme, primary: e.target.value } })} /></Field>
        <Field label="Accent colour"><Input type="color" value={f.theme.accent} onChange={e => setF({ ...f, theme: { ...f.theme, accent: e.target.value } })} /></Field>
      </div>
      <div className="card row"><img src={preview.logo} alt="" style={{ height: 48 }} /><strong>{preview.name}</strong><span className="muted">{preview.tagline}</span></div>
      {err && <div className="error-box" role="alert">{err}</div>}
      <p className="small muted">Changing the number of tables only changes the label here for now; adding or retiring table rows stays in the old app until the next phase.</p>
      <Button variant="primary" size="lg" busy={save.isPending} onClick={submit}>Save</Button>
    </div>
  );
}
