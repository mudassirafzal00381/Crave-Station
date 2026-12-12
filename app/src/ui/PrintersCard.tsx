// Printers of this device: which one prints receipts, and whether this PC prints
// the kitchen tickets. Kept on the device, not in the database.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { newestPaper } from '../data/kitchen';
import { keys, useStations } from '../data/queries';
import { kitchenQueue, listPrinters, printerFor, printHtml, printsSilently, type PrintTarget } from '../lib/print';
import { Button } from './Button';
import { Check, Field, Select } from './Field';
import { toast, toastError } from './toast';

const TEST = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>@page{size:80mm auto;margin:0}body{font:700 16px Arial;width:72mm;padding:4mm;text-align:center}</style></head>
  <body>TEST PRINT<br>This printer works.<br>&nbsp;</body></html>`;

export function PrintersCard() {
  const qc = useQueryClient();
  const silent = printsSilently();
  const printers = useQuery({ queryKey: ['printers'], queryFn: listPrinters, enabled: silent }).data ?? [];
  const stations = (useStations().data ?? []).filter(s => s.active);
  const [queue, setQueue] = useState(kitchenQueue.get);
  const [, redraw] = useState(0);
  const save = (q: typeof queue) => { kitchenQueue.set(q); setQueue(q); void qc.invalidateQueries({ queryKey: keys.kitchen }); };
  const toggle = (on: boolean) => { if (!on) save(null); else newestPaper().then(after => save({ after, skip: [] }), toastError); };
  const test = (target: PrintTarget) => void printHtml(TEST, target).then(() => toast('Sent to the printer'), toastError);

  const choice = (target: PrintTarget, label: string, none: string, stationId?: number) => {
    const off = stationId != null && !!queue?.skip.includes(stationId);
    return (
      <div className="row wrap" style={{ alignItems: 'end' }} key={target}>
        <div className="grow"><Field label={label}>
          <Select aria-label={label} value={off ? '-' : printerFor.get(target)} onChange={e => {
            const v = e.target.value;
            if (stationId != null && queue) save({ ...queue, skip: [...queue.skip.filter(x => x !== stationId), ...(v === '-' ? [stationId] : [])] });
            printerFor.set(target, v === '-' ? '' : v);
            redraw(n => n + 1);
          }}>
            <option value="">{none}</option>
            {printers.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
            {stationId != null && <option value="-">Do not print here</option>}
          </Select>
        </Field></div>
        <Button size="lg" disabled={off} onClick={() => test(target)} aria-label={`Test print: ${label}`}>Test print</Button>
      </div>
    );
  };

  return (
    <section className="card stack" aria-label="Printers">
      <h2>Printers of this device</h2>
      {!silent && <p className="small muted">In a browser every print asks first. For printing without questions use the Crave Station program on the PC with the printer.</p>}
      {silent && choice('receipt', 'Receipt printer', 'Windows default printer')}
      <Check label="This PC prints the kitchen tickets (KOT) automatically" checked={!!queue} onChange={e => toggle(e.target.checked)} />
      {queue && silent && choice('kitchen', 'Kitchen printer', 'Windows default printer')}
      {queue && stations.map(s => choice(`kitchen_${s.id}`, `Station: ${s.name}`, 'Same as the kitchen printer', s.id))}
      {queue && <p className="small muted">Switch this on at one PC only, or give each station its own PC. Every ticket is printed once, whoever prints it.</p>}
    </section>
  );
}
