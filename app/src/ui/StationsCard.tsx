// Optional kitchen stations (oven, fryer, counter) and the menu categories of each.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { saveStation, type Station } from '../data/kitchen';
import { keys, useMenu, useStations } from '../data/queries';
import { Button } from './Button';
import { Field, Input } from './Field';
import { QueryState } from './QueryState';
import { toast, toastError } from './toast';

export function StationsCard() {
  const qc = useQueryClient();
  const stations = useStations();
  const categories = (useMenu().data?.categories ?? []).filter(c => c.name !== 'Deals');
  const [name, setName] = useState('');
  const save = useMutation({
    mutationFn: (s: Omit<Station, 'id'> & { id: number | null }) => saveStation(s),
    onSuccess: () => { toast('Saved ✓'); setName(''); }, onError: toastError,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.kitchen }),
  });
  const flip = (s: Station, id: number) => save.mutate({ ...s, categories: s.categories.includes(id) ? s.categories.filter(c => c !== id) : [...s.categories, id] });
  return (
    <section className="card stack" aria-label="Kitchen stations">
      <h2>Kitchen stations</h2>
      <p className="small muted">Only if your kitchen works at separate places, for example Oven, Fryer and Counter. Each station gets its own ticket with its own categories. A deal is split by itself. Without stations the whole order is one ticket.</p>
      <QueryState isLoading={stations.isLoading} error={stations.error} onRetry={() => void stations.refetch()}>
        {(stations.data ?? []).map(s => (
          <div key={s.id} className="stack" role="group" aria-label={`Station ${s.name}`} style={{ gap: 6 }}>
            <div className="row between wrap">
              <span><strong>{s.name}</strong> {!s.active && <span className="badge">Off</span>}</span>
              <Button variant={s.active ? 'danger' : 'success'} disabled={save.isPending} onClick={() => save.mutate({ ...s, active: !s.active })}>{s.active ? 'Switch off' : 'Switch on'}</Button>
            </div>
            {s.active && (
              <div className="row wrap" style={{ gap: 6 }}>
                {categories.map(c => (
                  <Button key={c.id} selected={s.categories.includes(c.id)} aria-pressed={s.categories.includes(c.id)} disabled={save.isPending} onClick={() => flip(s, c.id)}>{c.name}</Button>
                ))}
              </div>
            )}
          </div>
        ))}
      </QueryState>
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <div className="grow"><Field label="New station"><Input value={name} maxLength={40} onChange={e => setName(e.target.value)} /></Field></div>
        <Button size="lg" busy={save.isPending} disabled={!name.trim()} onClick={() => save.mutate({ id: null, name, active: true, categories: [] })}>Add station</Button>
      </div>
    </section>
  );
}
