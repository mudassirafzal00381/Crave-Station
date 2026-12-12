import type { ApprovalAction, Reason } from '../data/types';
import { REASONS, reasonLabel } from '../lib/reasons';
import { Field, Input, Select } from './Field';

/** Reason dropdown plus free text (needed for "Other"). */
export function ReasonFields({ kind, value, onChange }: { kind: ApprovalAction; value: Reason; onChange: (r: Reason) => void }) {
  return (
    <>
      <Field label="Reason">
        <Select value={value.code} onChange={e => onChange({ ...value, code: e.target.value })}>
          <option value="">— choose a reason —</option>
          {REASONS[kind].map(c => <option key={c} value={c}>{reasonLabel(c)}</option>)}
        </Select>
      </Field>
      <Field label={value.code === 'other' ? 'Details (required)' : 'Details (optional)'}>
        <Input value={value.text} maxLength={300} onChange={e => onChange({ ...value, text: e.target.value })} />
      </Field>
    </>
  );
}
