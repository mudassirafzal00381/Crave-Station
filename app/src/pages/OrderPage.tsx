import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlreadySentError, submitOrder, validateNewOrder } from '../data/api';
import { effectivePrice } from '../data/mappers';
import { refreshBilling, useMenu, useShift, useTables } from '../data/queries';
import { ORDER_TYPES, type Deal, type MenuData, type MenuItem, type Modifier, type ModifierGroup, type OrderLine, type Variant } from '../data/types';
import { computeBill, lineTotal, unitPrice } from '../lib/bill';
import { dateTimeText } from '../lib/businessDate';
import { printHtml } from '../lib/print';
import { buildKotHtml } from '../lib/receipt';
import { useBrand } from '../state/brand';
import { useCart } from '../state/cart';
import { autoPrintKot, dealChoices, dealText, modifierGroupsFor, optionPrice, type DealChoice } from '../lib/menuRules';
import { Button } from '../ui/Button';
import { Check, Field, Input, Select, TextArea } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { PriceTbdBanner } from '../ui/PriceTbdBanner';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';
import { toast, toastError } from '../ui/toast';

const DEALS_TAB = '__deals__';

function ModifierPicker({ menu, item, variant, onDone, onCancel }: {
  menu: MenuData; item: MenuItem; variant: Variant | null; onDone: (mods: Modifier[]) => void; onCancel: () => void;
}) {
  const money = useMoney();
  const groups = modifierGroupsFor(menu, item);
  const size = variant?.code ?? '';
  const [picked, setPicked] = useState<Record<number, number[]>>({});
  const [err, setErr] = useState('');
  const toggle = (g: ModifierGroup, optId: number) => {
    const cur = picked[g.id] ?? [];
    let next: number[];
    if (g.maxSelect === 1) next = cur.includes(optId) ? [] : [optId];
    else next = cur.includes(optId) ? cur.filter(x => x !== optId) : [...cur, optId];
    setPicked({ ...picked, [g.id]: next });
  };
  const confirm = () => {
    for (const g of groups) {
      const n = (picked[g.id] ?? []).length;
      if (g.maxSelect && n > g.maxSelect) return setErr(`${g.name}: choose at most ${g.maxSelect}`);
      if (n < g.minSelect) return setErr(`${g.name}: choose at least ${g.minSelect}`);
    }
    const mods: Modifier[] = [];
    for (const g of groups) for (const id of picked[g.id] ?? []) {
      const o = g.options.find(x => x.id === id);
      if (o) mods.push({ group: g.name, name: o.name, price: optionPrice(o.prices, size) });
    }
    onDone(mods);
  };
  return (
    <Modal title={`${item.name}${variant ? ` (${variant.label})` : ''}`} onClose={onCancel}>
      <div className="stack">
        {groups.map(g => (
          <fieldset key={g.id} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend><strong>{g.name}</strong> <span className="tiny muted">{g.maxSelect === 1 ? 'choose one' : g.maxSelect ? `up to ${g.maxSelect}` : 'any'}</span></legend>
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
              {g.options.filter(o => o.active).map(o => {
                const on = (picked[g.id] ?? []).includes(o.id);
                const p = optionPrice(o.prices, size);
                return (
                  <Button key={o.id} selected={on} onClick={() => toggle(g, o.id)}>
                    {o.name}{p ? ` +${money(p)}` : ''}{o.priceTbd ? ' (TBD)' : ''}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        ))}
        {err && <div className="error-box" role="alert">{err}</div>}
        <Button variant="primary" size="lg" block onClick={confirm}>Add to order</Button>
      </div>
    </Modal>
  );
}

const NOT_LISTED = 'none';

/** Which pizza, drink … goes into the deal: the kitchen needs it, and the stock is taken from its recipe. */
function DealPicker({ deal, choices, onDone, onCancel }: {
  deal: Deal; choices: DealChoice[]; onDone: (picked: { componentId: number; itemId: number | null }[]) => void; onCancel: () => void;
}) {
  const [picked, setPicked] = useState<string[]>(() => choices.map(c => (c.items.length ? '' : NOT_LISTED)));
  return (
    <Modal title={`${deal.name}: choose the items`} onClose={onCancel}>
      <div className="stack">
        {choices.map((c, i) => (
          <Field key={i} label={c.label}>
            <Select value={picked[i]} onChange={e => setPicked(picked.map((p, j) => (j === i ? e.target.value : p)))}>
              <option value="">— choose —</option>
              {c.items.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value={NOT_LISTED}>Not in this list</option>
            </Select>
          </Field>
        ))}
        <Button variant="primary" size="lg" block disabled={picked.includes('')}
          onClick={() => onDone(choices.map((c, i) => ({ componentId: c.componentId, itemId: picked[i] === NOT_LISTED ? null : Number(picked[i]) })))}>
          Add to order
        </Button>
      </div>
    </Modal>
  );
}

export function OrderPage() {
  const menuQ = useMenu();
  const tablesQ = useTables();
  const shift = useShift();
  const cart = useCart();
  const brand = useBrand();
  const money = useMoney();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState<string>('');
  const [search, setSearch] = useState('');
  const [sizeFor, setSizeFor] = useState<MenuItem | null>(null);
  const [modsFor, setModsFor] = useState<{ item: MenuItem; variant: Variant | null } | null>(null);
  const [dealFor, setDealFor] = useState<{ deal: Deal; choices: DealChoice[] } | null>(null);
  const [printKot, setPrintKot] = useState(autoPrintKot.get());

  useEffect(() => { void useCart.getState().restore(); }, []);

  const menu = menuQ.data;
  const categories = useMemo(() => (menu ? menu.categories.map(c => c.name).filter(n => n !== 'Deals') : []), [menu]);
  const activeTab = tab || categories[0] || DEALS_TAB;

  const addItem = (item: MenuItem, variant: Variant | null, mods: Modifier[]) => {
    const base = variant ? variant.price : effectivePrice(item);
    cart.add({
      name: variant ? `${item.name} (${variant.label})` : item.name, qty: 1, price: unitPrice(base, mods),
      itemId: item.id, size: variant?.label, modifiers: mods.length ? mods : undefined,
    });
    toast(`${item.name} added`);
  };

  const pickItem = (item: MenuItem) => {
    if (!menu) return;
    if (item.variants.length) return setSizeFor(item);
    if (modifierGroupsFor(menu, item).length) return setModsFor({ item, variant: null });
    addItem(item, null, []);
  };

  const pickVariant = (item: MenuItem, v: Variant) => {
    setSizeFor(null);
    if (menu && modifierGroupsFor(menu, item).length) setModsFor({ item, variant: v });
    else addItem(item, v, []);
  };

  const addDeal = (d: Deal, choices: NonNullable<OrderLine['choices']>) => {
    if (!menu) return;
    cart.add({ name: `Deal: ${d.name}`, qty: 1, price: d.price, dealId: d.id, desc: dealText(menu, d, choices), choices: choices.length ? choices : undefined });
    toast(`${d.name} added`);
  };

  const pickDeal = (d: Deal) => {
    const choices = menu ? dealChoices(menu, d) : [];
    if (choices.some(c => c.items.length)) setDealFor({ deal: d, choices });
    else addDeal(d, choices.map(c => ({ componentId: c.componentId, itemId: null })));
  };

  const send = useMutation({
    mutationFn: () => submitOrder({
      orderType: cart.orderType, tableId: cart.tableId, lines: cart.lines, note: cart.note,
      customerPhone: cart.customerPhone, customerAddress: cart.customerAddress,
    }, cart.key),
    onSuccess: async order => {
      toast(order.isAddOn ? 'Add-on sent to kitchen ✓' : 'Order sent to kitchen ✓');
      if (printKot) {
        void printHtml(buildKotHtml({ brand, order: { ...order }, printedAt: dateTimeText(new Date(), brand.timezone) }), 'kitchen').catch(toastError);
      }
      cart.reset();
      navigate('/tables');
      await refreshBilling(qc);
    },
    onError: e => { if (e instanceof AlreadySentError) cart.newKey(); toastError(e); },
  });

  const q = search.trim().toLowerCase();
  const visibleItems = (menu?.items ?? []).filter(i => (q ? i.name.toLowerCase().includes(q) : i.category === activeTab));
  const visibleDeals = (menu?.deals ?? []).filter(d => (q ? d.name.toLowerCase().includes(q) : activeTab === DEALS_TAB));
  const sub = computeBill({ lines: cart.lines }).sub;
  const problem = validateNewOrder(cart) ?? (shift.data && !shift.data.shift ? 'Open the shift first.' : null);

  return (
    <QueryState isLoading={menuQ.isLoading} error={menuQ.error} onRetry={() => void menuQ.refetch()}>
      {menu && <PriceTbdBanner menu={menu} />}
      <div className="order-layout">
        <section className="stack" aria-label="Menu">
          <div className="row wrap">
            {ORDER_TYPES.map(t => (
              <Button key={t} size="lg" selected={cart.orderType === t} onClick={() => cart.setOrderType(t)}>{t}</Button>
            ))}
          </div>
          {cart.orderType === 'Dine-in' && (
            <Field label="Table">
              <Select value={cart.tableId ?? ''} onChange={e => cart.setTable(e.target.value ? Number(e.target.value) : null)} aria-label="Table">
                <option value="">— choose a table —</option>
                {(tablesQ.data ?? []).map(t => <option key={t.id} value={t.id}>Table {t.id}{t.status === 'occupied' ? ' (occupied — add-on)' : ''}</option>)}
              </Select>
            </Field>
          )}
          {cart.orderType === 'Delivery' && (
            <div className="grid" style={{ gridTemplateColumns: '1fr 2fr' }}>
              <Field label="Customer phone"><Input inputMode="tel" value={cart.customerPhone} onChange={e => cart.setField('customerPhone', e.target.value)} /></Field>
              <Field label="Address"><Input value={cart.customerAddress} onChange={e => cart.setField('customerAddress', e.target.value)} /></Field>
            </div>
          )}
          <Input type="search" placeholder="Search menu…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search menu" />
          {!q && (
            <div className="cat-tabs" role="tablist">
              {categories.map(c => <Button key={c} role="tab" aria-selected={activeTab === c} selected={activeTab === c} onClick={() => setTab(c)}>{c}</Button>)}
              <Button role="tab" aria-selected={activeTab === DEALS_TAB} selected={activeTab === DEALS_TAB} onClick={() => setTab(DEALS_TAB)}>Deals</Button>
            </div>
          )}
          <div className="menu-grid">
            {visibleItems.map(i => (
              <button key={i.id} type="button" className="menu-tile" disabled={!i.available} onClick={() => pickItem(i)}>
                <span className="name">{i.img && i.img.length <= 4 ? `${i.img} ` : ''}{i.name}</span>
                {i.description && <span className="tiny muted">{i.description}</span>}
                <span className="price">
                  {i.variants.length ? `from ${money(Math.min(...i.variants.map(v => v.price)))}` : money(effectivePrice(i))}
                  {i.priceTbd && <span className="badge badge-amber" style={{ marginLeft: 6 }}>TBD</span>}
                </span>
              </button>
            ))}
            {visibleDeals.map(d => (
              <button key={d.id} type="button" className="menu-tile deal" disabled={!d.available} onClick={() => pickDeal(d)}>
                <span className="name">{d.name}</span>
                <span className="tiny muted">{(d.components.length ? d.components.map(c => c.label) : d.items).join(' + ')}</span>
                <span className="price">{money(d.price)}{d.priceTbd && <span className="badge badge-amber" style={{ marginLeft: 6 }}>TBD</span>}</span>
              </button>
            ))}
            {!visibleItems.length && !visibleDeals.length && <p className="muted">Nothing here.</p>}
          </div>
        </section>

        <aside className="card cart stack" aria-label="Current order">
          <div className="row between">
            <h2 style={{ margin: 0 }}>
              {cart.orderType === 'Dine-in' ? (cart.tableId != null ? `Table ${cart.tableId}` : 'Dine-in') : cart.orderType}
            </h2>
            {cart.lines.length > 0 && <Button variant="ghost" onClick={() => cart.reset()}>Clear</Button>}
          </div>
          {cart.lines.length === 0 && <p className="muted">Tap menu items to add them.</p>}
          {cart.lines.map((l, idx) => (
            <div className="cart-line" key={idx} data-testid="cart-line">
              <div className="stack" style={{ gap: 4 }}>
                <strong>{l.name}</strong>
                {l.modifiers?.length ? <span className="mods">+ {l.modifiers.map(m => m.name).join(', ')}</span> : null}
                {l.desc && <span className="mods">↳ {l.desc}</span>}
                <span className="small muted">{money(l.price)} each</span>
              </div>
              <div className="stack" style={{ gap: 6, alignItems: 'flex-end' }}>
                <strong>{money(lineTotal(l))}</strong>
                <div className="qty">
                  <Button onClick={() => cart.changeQty(idx, -1)} aria-label={`Less ${l.name}`}>−</Button>
                  <span aria-label="Quantity" style={{ minWidth: 28, textAlign: 'center', fontWeight: 800 }}>{l.qty}</span>
                  <Button onClick={() => cart.changeQty(idx, 1)} aria-label={`More ${l.name}`}>+</Button>
                </div>
              </div>
            </div>
          ))}
          <Field label="Kitchen note"><TextArea value={cart.note} onChange={e => cart.setField('note', e.target.value)} maxLength={300} /></Field>
          <div className="total-row"><span>Subtotal</span><span data-testid="cart-subtotal">{money(sub)}</span></div>
          <Check label="Print kitchen ticket (KOT) on send" checked={printKot} onChange={e => { setPrintKot(e.target.checked); autoPrintKot.set(e.target.checked); }} />
          {problem && cart.lines.length > 0 && <div className="small error">{problem}</div>}
          <Button variant="primary" size="xl" block busy={send.isPending} disabled={!!problem} onClick={() => send.mutate()}>Send to kitchen</Button>
        </aside>
      </div>

      {sizeFor && (
        <Modal title={`Size for ${sizeFor.name}`} onClose={() => setSizeFor(null)}>
          <div className="stack">
            {sizeFor.variants.map(v => (
              <Button key={v.label} size="lg" block onClick={() => pickVariant(sizeFor, v)}>
                <span className="grow" style={{ textAlign: 'left' }}>{v.label}</span><span>{money(v.price)}</span>
              </Button>
            ))}
          </div>
        </Modal>
      )}
      {dealFor && (
        <DealPicker deal={dealFor.deal} choices={dealFor.choices} onCancel={() => setDealFor(null)}
          onDone={picked => { addDeal(dealFor.deal, picked); setDealFor(null); }} />
      )}
      {modsFor && menu && (
        <ModifierPicker menu={menu} item={modsFor.item} variant={modsFor.variant}
          onCancel={() => setModsFor(null)} onDone={mods => { addItem(modsFor.item, modsFor.variant, mods); setModsFor(null); }} />
      )}
    </QueryState>
  );
}
