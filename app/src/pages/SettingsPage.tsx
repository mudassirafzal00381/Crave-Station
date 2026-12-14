// Business & brand settings (owner / manager). Saved to business_settings
// for every device; the database writes each change to audit_log (0005).
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { saveBrandRow, setApprovalPin, setTableCount } from '../data/api';
import { keys, useApprovers } from '../data/queries';
import { brandToRow, normalizeBrand, type Brand } from '../lib/brand';
import { deviceLabel, setDeviceLabel } from '../lib/device';
import { isValidPin } from '../lib/roles';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { PrintersCard } from '../ui/PrintersCard';
import { StationsCard } from '../ui/StationsCard';
import { TillsCard } from '../ui/TillsCard';
import { toast, toastError } from '../ui/toast';

/** The owner's PIN for approving on a cashier's screen. It cannot be used to sign in. */
function ApprovalPinCard({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const approvers = useApprovers();
  const hasPin = !!approvers.data?.find(a => a.userId === userId)?.needsPin;
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      if (!isValidPin(pin)) throw new Error('PIN must be 4 to 8 digits');
      if (pin !== again) throw new Error('The two PINs are not the same');
      await setApprovalPin(pin, current);
    },
    onSuccess: () => { toast('Approval PIN saved ✓'); setPin(''); setAgain(''); void qc.invalidateQueries({ queryKey: keys.approvers }); },
    onError: toastError,
    onSettled: () => setCurrent(''),
  });
  const field = (label: string, value: string, set: (v: string) => void) => (
    <Field label={label}><Input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={value} onChange={e => set(e.target.value.replace(/\D/g, ''))} /></Field>
  );
  return (
    <section className="card stack" aria-label="Approval PIN">
      <h2>Your approval PIN</h2>
      <p className="small muted">Lets you approve voids, refunds and discounts on a cashier's screen. Write it down safely: it can only be changed with the old PIN.</p>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', alignItems: 'end' }}>
        {hasPin && field('Current PIN', current, setCurrent)}
        {field('New PIN (4–8 digits)', pin, setPin)}
        {field('New PIN again', again, setAgain)}
        <Button size="lg" busy={save.isPending} onClick={() => save.mutate()}>{hasPin ? 'Change PIN' : 'Set PIN'}</Button>
      </div>
    </section>
  );
}

export default function SettingsPage() {
  const { profile } = useAuth();
  const [device, setDevice] = useState(deviceLabel);
  const brand = useBrand();
  const qc = useQueryClient();
  const [f, setF] = useState<Brand>(brand);
  const [err, setErr] = useState('');
  const isOwner = profile?.role === 'owner';
  const save = useMutation({
    mutationFn: async () => {
      if (f.tableCount !== brand.tableCount) await setTableCount(f.tableCount);
      await saveBrandRow(brandToRow(f));
    },
    onSuccess: () => { toast('Business settings saved ✓'); void qc.invalidateQueries({ queryKey: ['brand'] }); void qc.invalidateQueries({ queryKey: keys.tables }); },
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
    for (const [k, lo, hi] of [['taxPercent', 0, 100], ['serviceChargePercent', 0, 100], ['businessDayCutoffHour', 0, 23], ['tableCount', 0, 200], ['discountApprovalPercent', 0, 100], ['lossApprovalValue', 0, 1_000_000], ['cashShortageLimit', 0, 1_000_000], ['expiryWarningDays', 0, 365], ['kitchenLateMinutes', 1, 240]] as const) {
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
      <p className="muted">Shown on every screen, receipt and kitchen ticket, on all devices.{!isOwner && ' Tax, service charge, limits and the business day are set by the owner.'}</p>
      <div className="card grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
        {text('name', 'Business name', 80)}
        {text('tagline', 'Tagline', 120)}
        {text('address', 'Address', 200)}
        {text('phone', 'Phone', 60)}
        {isOwner && text('currency', 'Currency code', 3)}
        {text('currencySymbol', 'Currency symbol', 5)}
        {isOwner && number('taxPercent', 'Tax %', 0, 100)}
        {isOwner && number('serviceChargePercent', 'Service charge %', 0, 100)}
        {isOwner && number('discountApprovalPercent', 'Discounts above this % need a manager', 0, 100)}
        {isOwner && number('lossApprovalValue', 'Losses and free food above this cost need a manager', 0, 1_000_000)}
        {isOwner && number('cashShortageLimit', 'Alert me when a shift is short by more than (Rs.)', 0, 1_000_000)}
        {number('expiryWarningDays', 'Warn this many days before goods expire', 0, 365)}
        {number('kitchenLateMinutes', 'Kitchen ticket turns red after (minutes)', 1, 240)}
        {isOwner && number('businessDayCutoffHour', 'Business day starts at (hour)', 0, 23)}
        {number('tableCount', 'Number of dine-in tables', 0, 200)}
        {isOwner && text('timezone', 'Timezone', 60)}
        <Field label="Logo URL (https://…, empty = bundled)">
          <Input value={f.logo.startsWith('https://') ? f.logo : ''} onChange={e => setF({ ...f, logo: e.target.value || '/logo.png' })} />
        </Field>
        {text('receiptFooter', 'Receipt footer', 300)}
        <Field label="Primary colour"><Input type="color" value={f.theme.primary} onChange={e => setF({ ...f, theme: { ...f.theme, primary: e.target.value } })} /></Field>
        <Field label="Accent colour"><Input type="color" value={f.theme.accent} onChange={e => setF({ ...f, theme: { ...f.theme, accent: e.target.value } })} /></Field>
      </div>
      <div className="card row"><img src={preview.logo} alt="" style={{ height: 48 }} /><strong>{preview.name}</strong><span className="muted">{preview.tagline}</span></div>
      {err && <div className="error-box" role="alert">{err}</div>}
      <p className="small muted">More tables: type the new number in “Number of dine-in tables” and press Save. They are on the order screen at once. A smaller number takes the last tables away, if nobody sits there.</p>
      <Button variant="primary" size="lg" busy={save.isPending} onClick={submit}>Save</Button>
      <section className="card row wrap" aria-label="This device" style={{ alignItems: 'end' }}>
        <div className="grow"><Field label="Name of this device (shown in the audit log)"><Input value={device} maxLength={60} onChange={e => setDevice(e.target.value)} /></Field></div>
        <Button size="lg" onClick={() => { setDeviceLabel(device); toast('Device name saved ✓'); }}>Save name</Button>
      </section>
      <PrintersCard />
      <StationsCard />
      <TillsCard />
      {isOwner && profile && <ApprovalPinCard userId={profile.userId} />}
    </div>
  );
}
