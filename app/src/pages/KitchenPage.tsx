// Kitchen Display: every open ticket, oldest first, for a tablet on the wall.
import { useEffect, useRef, useState } from 'react';
import { useKitchenBoard, useStations } from '../data/queries';
import { sortTickets, type Ticket } from '../lib/kitchen';
import { chime, enableSound, soundReady } from '../lib/sound';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { QueryState } from '../ui/QueryState';
import { KitchenNav } from '../ui/SubNav';
import { TicketCard } from '../ui/TicketCard';
import { useNow } from '../ui/useNow';

const STATION_KEY = 'crave_kitchen_station';

/** The screen of a kitchen tablet must not go dark while this page is open. */
function useKeepAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const ask = () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      navigator.wakeLock.request('screen').then(l => { if (gone) void l.release(); else lock = l; }, () => undefined);
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { gone = true; document.removeEventListener('visibilitychange', ask); void lock?.release(); };
  }, []);
}

/** New order and cancellation each have their own sound; nothing sounds for what was there when the page opened. */
function useAlertSounds(tickets: Ticket[] | undefined) {
  const known = useRef<Map<number, number> | null>(null);
  useEffect(() => {
    if (!tickets) return;
    const before = known.current;
    const cancelled = (t: Ticket) => t.lines.reduce((n, l) => n + (l.cancelled ?? 0), 0);
    known.current = new Map(tickets.map(t => [t.id, cancelled(t)]));
    if (!before) return;
    if (tickets.some(t => t.status === 'new' && !before.has(t.id))) chime('order');
    else if (tickets.some(t => cancelled(t) > (before.get(t.id) ?? 0))) chime('cancel');
  }, [tickets]);
}

export function KitchenPage() {
  const board = useKitchenBoard();
  const stations = (useStations().data ?? []).filter(s => s.active);
  const brand = useBrand();
  const now = useNow();
  const [sound, setSound] = useState(soundReady);
  // '' = all, 0 = what belongs to no station, otherwise the station. Remembered on this tablet.
  const [chosen, setChosen] = useState(() => localStorage.getItem(STATION_KEY) ?? '');
  const station = chosen === '0' || stations.some(s => String(s.id) === chosen) ? chosen : '';
  const choose = (v: string) => { setChosen(v); localStorage.setItem(STATION_KEY, v); };
  const shown = board.data && sortTickets(board.data.filter(t => !station || String(t.stationId ?? 0) === station));
  useKeepAwake();
  useAlertSounds(shown);

  return (
    <div className="stack">
      <KitchenNav />
      <div className="row between wrap">
        <h1 style={{ margin: 0 }}>Kitchen</h1>
        <span className="row wrap">
          <span className="muted">{shown?.length ?? 0} open</span>
          <Button variant={sound ? 'ghost' : 'accent'} onClick={() => { void enableSound().then(on => { setSound(on); if (on) chime('order'); }); }}>
            {sound ? 'Test the sound' : 'Turn the sound on'}</Button>
        </span>
      </div>
      {stations.length > 0 && (
        <div className="cat-tabs" role="group" aria-label="Station">
          {[['', 'All'], ...stations.map(s => [String(s.id), s.name]), ['0', 'Other']].map(([v, text]) => (
            <Button key={v} selected={station === v} onClick={() => choose(v!)}>{text}</Button>
          ))}
        </div>
      )}
      <QueryState isLoading={board.isLoading} error={board.error} onRetry={() => void board.refetch()}>
        {shown?.length === 0 && <div className="card center muted">No open tickets ✓</div>}
        <div className="kitchen-grid">
          {shown?.map(t => <TicketCard key={t.id} t={t} now={now} lateMinutes={brand.kitchenLateMinutes} />)}
        </div>
      </QueryState>
    </div>
  );
}
