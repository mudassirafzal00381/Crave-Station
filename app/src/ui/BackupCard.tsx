// How old is the newest backup? Red after 26 hours (decided by the database).
import { useBackupStatus } from '../data/queries';
import { timeText } from '../lib/report';
import { useBrand } from '../state/brand';

export function BackupCard() {
  const brand = useBrand();
  const { data: b } = useBackupStatus();
  if (!b) return null;
  const size = b.sizeBytes >= 1_000_000 ? `${(b.sizeBytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(b.sizeBytes / 1000))} KB`;
  return (
    <section className={b.late ? 'error-box stack' : 'card stack'} aria-label="Backup" data-testid="backup" data-late={b.late}>
      <div className="row between"><h2>Last backup</h2><span className={`badge ${b.late ? 'badge-red' : 'badge-green'}`}>{b.late ? (b.lastOk ? 'Too old' : 'None yet') : 'OK'}</span></div>
      <div className="small">{b.lastOk ? `${timeText(b.lastOk, brand.timezone)}, ${size}${b.restoreTested ? ', tested by restoring it' : ''}` : 'No backup has been made yet.'}</div>
      {b.failed && <div className="small">The try of {timeText(b.failed.at, brand.timezone)} did not work{b.failed.note ? `: ${b.failed.note}` : '.'}</div>}
      {b.late && <div className="small">There should be one every day. Open GitHub → Actions → “Daily backup” to see why, or call your support.</div>}
    </section>
  );
}
