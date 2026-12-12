// Shortages above the owner's limit, on top of every screen until the owner has seen them.
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { keys, useAlerts } from '../data/queries';
import { seenAlert } from '../data/staffcash';
import { Button } from './Button';
import { toastError } from './toast';

export function OwnerAlerts() {
  const qc = useQueryClient();
  const alerts = useAlerts();
  const seen = useMutation({ mutationFn: seenAlert, onError: toastError, onSettled: () => qc.invalidateQueries({ queryKey: keys.shift }) });
  return (
    <>
      {(alerts.data ?? []).map(a => (
        <div key={a.id} className="error-box row between wrap" role="alert" data-testid="owner-alert" style={{ marginBottom: 12 }}>
          <span><strong>Cash shortage.</strong> {a.message}</span>
          <span className="row">
            <Link className="btn" to={`/shift/summary${a.date ? `?day=${a.date}` : ''}`}>Show the day</Link>
            <Button busy={seen.isPending && seen.variables === a.id} onClick={() => seen.mutate(a.id)}>Seen</Button>
          </span>
        </div>
      ))}
    </>
  );
}
