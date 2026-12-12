import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { requestApproval } from '../data/api';
import { useApprovers } from '../data/queries';
import type { ApprovalAction, Reason } from '../data/types';
import { reasonReady } from '../lib/reasons';
import { roleLabel } from '../lib/roles';
import { Button } from './Button';
import { Field, Input, Select } from './Field';
import { Modal } from './Modal';
import { QueryState } from './QueryState';
import { ReasonFields } from './ReasonFields';

/**
 * Manager approval: the manager picks their name and types their own PIN on
 * this screen. The database checks the PIN and gives a one-time approval for
 * exactly this action, record and amount; `run` then does the work with it.
 */
export function ApprovalModal({ title, action, target, amount, confirmLabel, withReason = true, blocked, children, run, onClose }: {
  title: string; action: ApprovalAction; target: string; amount: number; confirmLabel: string;
  /** false: the reason was already asked on the page (discount). */
  withReason?: boolean;
  /** Why the action cannot be confirmed yet. */
  blocked?: string | null;
  children?: ReactNode;
  run: (approvalId: string, reason: Reason) => Promise<void>;
  onClose: () => void;
}) {
  const approvers = useApprovers();
  const [picked, setPicked] = useState('');
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState<Reason>({ code: '', text: '' });
  const list = approvers.data ?? [];
  const approver = list.find(a => a.userId === picked) ?? (list.length === 1 ? list[0] : undefined);

  const go = useMutation({
    mutationFn: async () => {
      const id = await requestApproval({ approverId: approver!.userId, pin, action, target, maxAmount: amount });
      await run(id, reason);
    },
    // An approval works once: after any problem the manager types the PIN again.
    onError: () => setPin(''),
  });
  const ready = !blocked && !!approver && (!approver.needsPin || /^\d{4,8}$/.test(pin)) && (!withReason || reasonReady(reason));
  const submit = (e: FormEvent) => { e.preventDefault(); if (ready && !go.isPending) go.mutate(); };

  return (
    <Modal title={title} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {children}
        {withReason && <ReasonFields kind={action} value={reason} onChange={setReason} />}
        <QueryState isLoading={approvers.isLoading} error={approvers.error} onRetry={() => void approvers.refetch()}>
          {list.length === 0 ? (
            <div className="error-box" role="alert">
              Nobody can approve on this screen yet. The owner can add a manager (Staff) or set an approval PIN (Business).
            </div>
          ) : (
            <>
              <Field label="Approved by">
                <Select value={approver?.userId ?? ''} onChange={e => { setPicked(e.target.value); setPin(''); }}>
                  <option value="">— choose the manager —</option>
                  {list.map(a => <option key={a.userId} value={a.userId}>{a.name} ({roleLabel(a.role)})</option>)}
                </Select>
              </Field>
              {approver?.needsPin && (
                <Field label="Manager PIN (typed by the manager)">
                  <Input type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin}
                    onChange={e => setPin(e.target.value.replace(/\D/g, ''))} />
                </Field>
              )}
            </>
          )}
        </QueryState>
        {blocked && <div className="small error">{blocked}</div>}
        {go.error && <div className="error-box" role="alert">{go.error.message}</div>}
        <Button type="submit" variant="primary" size="lg" block busy={go.isPending} disabled={!ready}>{confirmLabel}</Button>
      </form>
    </Modal>
  );
}
