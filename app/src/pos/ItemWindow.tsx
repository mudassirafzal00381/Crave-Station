// One window for an item: extras on top, the sizes below. A tap on a size adds
// it and closes the window. Also opened from a line of the order to change it.
import { useEffect, useRef, useState } from 'react';
import type { MenuData, MenuItem, OrderLine, Variant } from '../data/types';
import { effectivePrice } from '../data/mappers';
import { unitPrice } from '../lib/bill';
import { moveFocus } from '../lib/arrows';
import { modifierGroupsFor, optionPrice } from '../lib/menuRules';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { useMoney } from '../ui/money';
import { hasMouse } from '../ui/useWide';
import { extrasProblem, itemLine, modifiersOf, toggleExtra } from './posLogic';

export function ItemWindow({ menu, item, line, onDone, onClose }: {
  menu: MenuData; item: MenuItem; /** The line that is changed; none = a new one. */ line?: OrderLine; onDone: (l: OrderLine) => void; onClose: () => void;
}) {
  const money = useMoney();
  const groups = modifierGroupsFor(menu, item);
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(groups.flatMap(g => g.options
    .filter(o => line?.modifiers?.some(m => m.name === o.name && (!m.group || m.group === g.name))).map(o => o.id))));
  const [note, setNote] = useState(line?.note ?? '');
  const sizes = useRef<HTMLDivElement>(null);
  useEffect(() => { if (hasMouse()) sizes.current?.querySelector('button')?.focus(); }, []);

  const problem = extrasProblem(groups, picked);
  const done = (v: Variant | null) => onDone(itemLine(item, v, modifiersOf(groups, picked, v?.code ?? ''), line?.qty ?? 1, note));
  const priceOf = (v: Variant | null) => money(unitPrice(v ? v.price : effectivePrice(item), modifiersOf(groups, picked, v?.code ?? '')));
  /** "+ Rs. 50" or, when it depends on the size, "+ Rs. 50 – 150". */
  const extraPrice = (prices: Record<string, number>) => {
    const all = (item.variants.length ? item.variants.map(v => v.code) : ['']).map(c => optionPrice(prices, c));
    const [low, high] = [Math.min(...all), Math.max(...all)];
    return high === 0 ? '' : low === high ? `+ ${money(low)}` : `+ ${money(low)} – ${(high / 100).toLocaleString('en-US')}`;
  };
  return (
    <Modal title={item.name} onClose={onClose} footer={(
      <div className="stack">
        {problem && <div className="error" role="alert">{problem}</div>}
        {item.variants.length > 0 && <strong>{line ? 'Choose the size to save' : 'Choose the size: it is added at once'}</strong>}
        <div className="size-buttons" ref={sizes} onKeyDown={e => { if (moveFocus(e.currentTarget, e.key)) e.preventDefault(); }}>
          {item.variants.map(v => (
            <Button key={v.label} variant={line?.size === v.label ? 'accent' : 'primary'} size="xl" disabled={!!problem} onClick={() => done(v)}>
              <span>{v.label}</span><span>{priceOf(v)}</span>
            </Button>
          ))}
          {!item.variants.length && <Button variant="primary" size="xl" disabled={!!problem} onClick={() => done(null)}><span>{line ? 'Save' : 'Add to order'}</span><span>{priceOf(null)}</span></Button>}
        </div>
      </div>
    )}>
      <div className="stack">
        {groups.map(g => (
          <fieldset key={g.id} className="extras">
            <legend><strong>{g.name}</strong> <span className="muted">{g.maxSelect === 1 ? 'choose one' : g.maxSelect ? `up to ${g.maxSelect}` : 'any'}</span></legend>
            <div className="option-grid">
              {g.options.filter(o => o.active).map(o => (
                <Button key={o.id} selected={picked.has(o.id)} onClick={() => setPicked(toggleExtra(g, picked, o.id))}>
                  <span>{picked.has(o.id) ? '✓ ' : ''}{o.name}</span> <span className="muted">{extraPrice(o.prices)}{o.priceTbd ? ' (TBD)' : ''}</span>
                </Button>
              ))}
            </div>
          </fieldset>
        ))}
        <Field label="Note for the kitchen (optional)"><Input value={note} maxLength={120} placeholder="no onions, well done …" onChange={e => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
