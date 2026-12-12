// Asks for a written reason, then does the work (cancel, close, take back).
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from './Button';
import { Field, Input } from './Field';
import { Modal } from './Modal';

export function ReasonPrompt({ title, text, confirmLabel, run, onClose }: {
  title: string; text: string; confirmLabel: string; run: (reason: string) => Promise<void>; onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const go = useMutation({ mutationFn: () => run(reason.trim()), onSuccess: onClose });
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        <p>{text}</p>
        <Field label="Reason"><Input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} /></Field>
        {go.error && <div className="error-box" role="alert">{go.error.message}</div>}
        <Button variant="primary" size="lg" block busy={go.isPending} disabled={!reason.trim()} onClick={() => go.mutate()}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}
