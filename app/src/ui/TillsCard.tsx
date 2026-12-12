// Cash drawers (tills). Most shops have one; a second counter gets its own.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { keys, useTills } from '../data/queries';
import { saveTill, type Till } from '../data/staffcash';
import { Button } from './Button';
import { Field, Input } from './Field';
import { QueryState } from './QueryState';
import { toast, toastError } from './toast';

export function TillsCard() {
  const qc = useQueryClient();
  const tills = useTills();
  const [name, setName] = useState('');
  const save = useMutation({
    mutationFn: (t: Omit<Till, 'id'> & { id: number | null }) => saveTill(t),
    onSuccess: () => { toast('Saved ✓'); setName(''); void qc.invalidateQueries({ queryKey: keys.shift }); }, onError: toastError,
  });
  return (
    <section className="card stack" aria-label="Tills">
      <h2>Tills (cash drawers)</h2>
      <p className="small muted">Every till has its own shift and its own count. Choose the till of a device on its Shift screen.</p>
      <QueryState isLoading={tills.isLoading} error={tills.error} onRetry={() => void tills.refetch()}>
        {(tills.data ?? []).map(t => (
          <div key={t.id} className="row between wrap">
            <span><strong>{t.name}</strong> {!t.active && <span className="badge">Off</span>}</span>
            <Button variant={t.active ? 'danger' : 'success'} onClick={() => save.mutate({ ...t, active: !t.active })}>{t.active ? 'Switch off' : 'Switch on'}</Button>
          </div>
        ))}
      </QueryState>
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <div className="grow"><Field label="New till"><Input value={name} maxLength={60} onChange={e => setName(e.target.value)} /></Field></div>
        <Button size="lg" busy={save.isPending} disabled={!name.trim()} onClick={() => save.mutate({ id: null, name, active: true })}>Add till</Button>
      </div>
    </section>
  );
}
