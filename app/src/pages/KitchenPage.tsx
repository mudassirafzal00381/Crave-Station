// Kitchen Display: every open ticket, oldest first, for a tablet on the wall.
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { moveTicket, reprint } from '../data/kitchen';
import { keys, useKitchenBoard, useStations } from '../data/queries';
import { elapsed, lateness, nextStatus, sortTickets, type Ticket, type TicketStatus } from '../lib/kitchen';
import { chime, enableSound, soundReady } from '../lib/sound';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { QueryState } from '../ui/QueryState';
import { KitchenNav } from '../ui/SubNav';
import { toast, toastError } from '../ui/toast';

const STATUS: Record<TicketStatus, [text: string, badge: string]> = {
  new: ['New', 'badge-amber'], preparing: ['Preparing', 'badge-blue'], ready: ['Ready', 'badge-green'], served: ['Served', ''], cancelled: ['CANCELLED', 'badge-red'],
};
const ACTION: Partial<Record<TicketStatus, string>> = { new: 'Start preparing', preparing: 'Mark ready ✓', ready: 'Served ✓', cancelled: 'OK, seen' };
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

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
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

function TicketCard({ t, now, lateMinutes }: { t: Ticket; now: number; lateMinutes: number }) {
  const qc = useQueryClient();
  const move = useMutation({
    mutationFn: () => moveTicket(t.id, nextStatus(t.status)!),
    onError: toastError,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.kitchen }),
  });
  const again = useMutation({ mutationFn: () => reprint(t.id, null, false), onSuccess: () => toast('Sent to the kitchen printer (DUPLICATE)'), onError: toastError });
  const late = lateness(t, lateMinutes, now);
  const [text, badge] = STATUS[t.status];
  return (
    <article className={`card ticket ${t.status} ${late}`} data-testid="kitchen-ticket" data-late={late} aria-label={`Order ${t.dayNo}${t.stationName ? ` ${t.stationName}` : ''}`}>
      <div className="row between">
        <h2 style={{ margin: 0 }}>{t.orderType === 'Dine-in' ? `TABLE ${t.tableId ?? ''}` : t.orderType.toUpperCase()}</h2>
        <span className="ticket-time" aria-label="Waiting time">{elapsed(t.since, now)}</span>
      </div>
      <div className="row wrap small" style={{ gap: 6 }}>
        <span className={`badge ${badge}`}>{text}</span>
        <strong>#{t.dayNo}</strong>
        {t.stationName && <span className="badge">{t.stationName}</span>}
        {t.isAddOn && <span className="badge badge-amber">ADD-ON</span>}
        {late === 'late' && <span className="badge badge-red">LATE</span>}
        <span className="muted">{t.waiter}</span>
      </div>
      {(t.customerPhone || t.customerAddress) && <div className="small">{[t.customerPhone, t.customerAddress].filter(Boolean).join(' · ')}</div>}
      <div style={{ margin: '8px 0' }}>
        {t.lines.map((l, i) => {
          const gone = l.cancelled ?? 0;
          return (
            <div key={i} className="ticket-line">
              {l.qty > gone && <div>{l.qty - gone}× {l.name}</div>}
              {gone > 0 && <div className="ticket-cancelled"><s>{gone}× {l.name}</s> CANCELLED</div>}
              {l.qty > gone && l.modifiers.map(m => <div key={m} className="mods">+ {m}</div>)}
              {l.qty > gone && l.details && <div className="mods">↳ {l.details}</div>}
            </div>
          );
        })}
      </div>
      {t.note && <div className="banner small"><strong>Note:</strong> {t.note}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        <Button variant={t.status === 'new' ? 'primary' : t.status === 'cancelled' ? 'danger' : 'success'} size="lg" className="grow" busy={move.isPending} onClick={() => move.mutate()}>{ACTION[t.status]}</Button>
        {t.status !== 'cancelled' && <Button size="lg" busy={again.isPending} onClick={() => again.mutate()}>Print again</Button>}
      </div>
    </article>
  );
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
