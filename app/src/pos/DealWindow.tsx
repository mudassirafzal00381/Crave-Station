// Which pizza, drink … goes into a deal: the kitchen needs it, and the stock is
// taken from its recipe. After the last choice the deal is in the order.
import { useState } from 'react';
import type { Deal, OrderLine } from '../data/types';
import type { DealChoice } from '../lib/menuRules';
import { moveFocus } from '../lib/arrows';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const NOT_LISTED = 0;

export function DealWindow({ deal, choices, onDone, onClose }: {
  deal: Deal; choices: DealChoice[]; onDone: (picked: NonNullable<OrderLine['choices']>) => void; onClose: () => void;
}) {
  const [picked, setPicked] = useState<(number | null)[]>(() => choices.map(c => (c.items.length ? null : NOT_LISTED)));
  const [at, setAt] = useState(() => Math.max(0, choices.findIndex(c => c.items.length)));
  const name = (i: number) => (picked[i] == null ? '—' : picked[i] === NOT_LISTED ? 'Not in this list' : choices[i]!.items.find(x => x.id === picked[i])?.name);
  const choose = (id: number) => {
    const next = picked.map((p, i) => (i === at ? id : p));
    const open = next.findIndex(p => p == null);
    if (open < 0) return onDone(choices.map((c, i) => ({ componentId: c.componentId, itemId: next[i] || null })));
    setPicked(next);
    setAt(open);
  };
  const c = choices[at]!;
  return (
    <Modal title={deal.name} onClose={onClose} wide>
      <div className="stack">
        {choices.length > 1 && (
          <div className="option-grid" role="group" aria-label="Parts of the deal">
            {choices.map((x, i) => <Button key={i} selected={i === at} disabled={!x.items.length} onClick={() => setAt(i)}><span>{x.label}</span> <span className="muted">{name(i)}</span></Button>)}
          </div>
        )}
        <h3>{c.label}: which one?</h3>
        <div className="option-grid" role="group" aria-label={c.label} onKeyDown={e => { if (moveFocus(e.currentTarget, e.key)) e.preventDefault(); }}>
          {c.items.map(x => <Button key={x.id} size="lg" selected={picked[at] === x.id} onClick={() => choose(x.id)}>{x.name}</Button>)}
          <Button size="lg" onClick={() => choose(NOT_LISTED)}>Not in this list</Button>
        </div>
      </div>
    </Modal>
  );
}
