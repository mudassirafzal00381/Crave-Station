// Menu admin (owner / manager): categories, items with sizes, sizes,
// modifier groups with a price per size, deals with their parts.
// Nothing is deleted: "Remove" retires a row (deleted_at / active = false).
// Recipes per item, size and extra, with their cost and margin, open from here.
// Every price change writes audit_log through a database trigger (0005).
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  retireCategory, retireDeal, retireMenuItem, saveCategory, saveDeal, saveMenuItem, saveModifierGroup, saveModifierOption, saveSize, setFavourite,
  type DealComponentDraft,
} from '../data/api';
import { keys, useCosts, useMenu } from '../data/queries';
import { costKey, type CostKind } from '../data/stock';
import type { Deal, MenuData, MenuItem, MenuSize, ModifierGroup, ModifierOption, Variant } from '../data/types';
import { parseRupeesInput, toRupees } from '../lib/money';
import { Button } from '../ui/Button';
import { Check, Field, Input, Select, TextArea } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { PriceTbdBanner } from '../ui/PriceTbdBanner';
import { QueryState } from '../ui/QueryState';
import { RecipeModal, type RecipeTarget } from '../ui/RecipeModal';
import { useMoney } from '../ui/money';
import { toast, toastError } from '../ui/toast';
import { Table } from '../ui/Table';

type Tab = 'items' | 'categories' | 'sizes' | 'modifiers' | 'deals';
const rs = (p: number) => (p ? String(toRupees(p)) : '');

function useSave<T>(fn: (v: T) => Promise<unknown>, done?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { toast('Saved ✓'); void qc.invalidateQueries({ queryKey: keys.menu }); done?.(); },
    onError: toastError,
  });
}

/** Recipe cost, food cost % and margin of one item, size, extra or deal. */
function CostText({ kind, id, size }: { kind: CostKind; id: number; size: string }) {
  const costs = useCosts();
  const money = useMoney();
  if (!costs.data) return <span className="muted">{costs.error ? 'cost not loaded' : '…'}</span>;
  const c = costs.data.get(costKey(kind, id, size));
  if (!c || !c.complete) return <span className="badge">{kind === 'deal' ? 'Recipe missing for a part' : 'No recipe'}</span>;
  return (
    <>
      <span>cost {c.estimate && 'up to '}{money(c.cost)}</span>
      {c.foodCostPercent !== null && c.margin !== null
        ? <span> · food cost {c.foodCostPercent}% · margin <span className={c.margin < 0 ? 'error' : ''}>{money(c.margin)}</span></span>
        : <span className="muted"> · no price yet</span>}
      {c.noCost > 0 && <span className="badge badge-amber" style={{ marginLeft: 6 }}>{c.noCost} ingredient(s) without cost</span>}
    </>
  );
}

// ── Items ──────────────────────────────────────────────────────────────────
function ItemEditor({ menu, item, onClose }: { menu: MenuData; item: MenuItem | null; onClose: () => void }) {
  const [f, setF] = useState(() => ({
    name: item?.name ?? '', category: item?.category ?? menu.categories[0]?.name ?? '', price: rs(item?.price ?? 0),
    salePrice: rs(item?.salePrice ?? 0), description: item?.description ?? '', img: item?.img ?? '',
    available: item?.available ?? true, priceTbd: item?.priceTbd ?? false,
    sized: (item?.variants.length ?? 0) > 0,
    variants: menu.sizes.filter(s => s.active).map(s => {
      const v = item?.variants.find(x => x.code === s.code || x.label === s.label);
      return { code: s.code, label: s.label, price: rs(v?.price ?? 0), on: !!v };
    }),
  }));
  const save = useSave(saveMenuItem, onClose);
  const submit = () => {
    const variants: Variant[] = f.sized ? f.variants.filter(v => v.on).map(v => ({ code: v.code, label: v.label, price: parseRupeesInput(v.price) })) : [];
    if (f.sized && !variants.length) return toastError('Tick at least one size');
    save.mutate({
      id: item?.id ?? Date.now(), isNew: !item, name: f.name, category: f.category, price: f.sized ? 0 : parseRupeesInput(f.price),
      salePrice: f.sized ? 0 : parseRupeesInput(f.salePrice), description: f.description, img: f.img, available: f.available,
      variants, priceTbd: f.priceTbd,
    });
  };
  return (
    <Modal title={item ? `Edit ${item.name}` : 'New menu item'} onClose={onClose} wide>
      <div className="stack">
        <div className="form-grid">
          <Field label="Name"><Input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Category">
            <Select value={f.category} onChange={e => setF({ ...f, category: e.target.value })}>
              {menu.categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Description"><TextArea value={f.description} maxLength={200} onChange={e => setF({ ...f, description: e.target.value })} /></Field>
        <Check label="This item has sizes" checked={f.sized} onChange={e => setF({ ...f, sized: e.target.checked })} />
        {f.sized ? (
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
            {f.variants.map((v, i) => (
              <div key={v.code} className="card stack">
                <Check label={v.label} checked={v.on} onChange={e => setF({ ...f, variants: f.variants.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)) })} />
                <Input inputMode="decimal" aria-label={`${v.label} price`} placeholder="Price" value={v.price} disabled={!v.on}
                  onChange={e => setF({ ...f, variants: f.variants.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)) })} />
              </div>
            ))}
          </div>
        ) : (
          <div className="form-grid">
            <Field label="Price"><Input inputMode="decimal" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} /></Field>
            <Field label="Sale price (optional, replaces price)"><Input inputMode="decimal" value={f.salePrice} onChange={e => setF({ ...f, salePrice: e.target.value })} /></Field>
          </div>
        )}
        <Field label="Emoji or short icon (optional)"><Input value={f.img} maxLength={4} onChange={e => setF({ ...f, img: e.target.value })} /></Field>
        <div className="row wrap">
          <Check label="Available" checked={f.available} onChange={e => setF({ ...f, available: e.target.checked })} />
          <Check label="PRICE_TBD (price not final)" checked={f.priceTbd} onChange={e => setF({ ...f, priceTbd: e.target.checked })} />
        </div>
        <Button variant="primary" size="lg" busy={save.isPending} onClick={submit}>Save item</Button>
      </div>
    </Modal>
  );
}

function ItemsTab({ menu }: { menu: MenuData }) {
  const money = useMoney();
  const [edit, setEdit] = useState<MenuItem | null | 'new'>(null);
  const [recipe, setRecipe] = useState<RecipeTarget | null>(null);
  const retire = useSave(retireMenuItem);
  return (
    <div className="stack">
      <div><Button variant="primary" size="lg" onClick={() => setEdit('new')}>+ New item</Button></div>
      {menu.categories.map(c => {
        const items = menu.items.filter(i => i.category === c.name);
        if (!items.length) return null;
        return (
          <div key={c.id} className="card">
            <h2>{c.name}</h2>
            <Table><tbody>
              {items.map(i => (
                <tr key={i.id} data-testid="menu-item">
                  <td><strong>{i.name}</strong>{!i.available && <span className="badge" style={{ marginLeft: 6 }}>Off</span>}
                    {i.priceTbd && <span className="badge badge-amber" style={{ marginLeft: 6 }}>PRICE_TBD</span>}</td>
                  <td className="small">{(i.variants.length ? i.variants : [{ code: '', label: '', price: i.salePrice || i.price }]).map(v => (
                    <div key={v.code || v.label} data-testid="cost-line"><strong>{v.code || v.label} {money(v.price)}</strong> · <CostText kind="item" id={i.id} size={v.code} /></div>
                  ))}</td>
                  <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
                    <StarButton kind="item" id={i.id} name={i.name} on={i.favourite} />
                    <Button onClick={() => setRecipe({ kind: 'item', id: i.id, name: i.name, sizes: i.variants.length ? i.variants : [{ code: '', label: '' }] })}>Recipe</Button>
                    <Button onClick={() => setEdit(i)}>Edit</Button>
                    <Button variant="danger" onClick={() => { if (window.confirm(`Remove ${i.name} from the menu?`)) retire.mutate(i.id); }}>Remove</Button>
                  </div></td>
                </tr>
              ))}
            </tbody></Table>
          </div>
        );
      })}
      {recipe && <RecipeModal target={recipe} onClose={() => setRecipe(null)} />}
      {edit && <ItemEditor menu={menu} item={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** Puts an item or deal in the first group of the order screen. */
function StarButton({ kind, id, name, on }: { kind: 'item' | 'deal'; id: number; name: string; on: boolean }) {
  const save = useSave(setFavourite);
  return (
    <Button selected={on} busy={save.isPending} aria-label={`Favourite: ${name}`} onClick={() => save.mutate({ kind, id, favourite: !on })}>{on ? '★ Favourite' : '☆ Favourite'}</Button>
  );
}

// ── Categories ─────────────────────────────────────────────────────────────
function CategoriesTab({ menu }: { menu: MenuData }) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: number; name: string; oldName: string } | null>(null);
  const save = useSave(saveCategory, () => { setName(''); setEditing(null); });
  const retire = useSave(retireCategory);
  return (
    <div className="card stack">
      <div className="row">
        <Input placeholder="New category name" value={name} maxLength={60} onChange={e => setName(e.target.value)} aria-label="New category name" />
        <Button variant="primary" busy={save.isPending} disabled={!name.trim()} onClick={() => save.mutate({ name })}>Add</Button>
      </div>
      <Table><tbody>
        {menu.categories.map(c => (
          <tr key={c.id}>
            <td>{editing?.id === c.id
              ? <Input value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} aria-label="Category name" />
              : <strong>{c.name}</strong>}</td>
            <td className="small muted">{menu.items.filter(i => i.category === c.name).length} items</td>
            <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
              {editing?.id === c.id
                ? <Button variant="primary" onClick={() => save.mutate(editing)}>Save</Button>
                : <Button onClick={() => setEditing({ id: c.id, name: c.name, oldName: c.name })}>Rename</Button>}
              <Button variant="danger" disabled={menu.items.some(i => i.category === c.name)}
                title="Only empty categories can be removed" onClick={() => retire.mutate(c.id)}>Remove</Button>
            </div></td>
          </tr>
        ))}
      </tbody></Table>
    </div>
  );
}

// ── Sizes ──────────────────────────────────────────────────────────────────
function SizesTab({ menu }: { menu: MenuData }) {
  const [draft, setDraft] = useState({ code: '', label: '', inches: '', sort: String(menu.sizes.length + 1) });
  const save = useSave(({ s, isNew }: { s: MenuSize; isNew: boolean }) => saveSize(s, isNew), () => setDraft({ code: '', label: '', inches: '', sort: '' }));
  return (
    <div className="card stack">
      <Table>
        <thead><tr><th>Code</th><th>Label</th><th>Inches</th><th>Active</th></tr></thead>
        <tbody>
          {menu.sizes.map(s => (
            <tr key={s.code}><td>{s.code}</td><td>{s.label}</td><td>{s.inches ?? ''}</td>
              <td><Check label={s.active ? 'Yes' : 'No'} checked={s.active} onChange={e => save.mutate({ s: { ...s, active: e.target.checked }, isNew: false })} /></td></tr>
          ))}
        </tbody>
      </Table>
      <div className="form-grid">
        <Field label="Code"><Input value={draft.code} maxLength={4} onChange={e => setDraft({ ...draft, code: e.target.value.toUpperCase() })} /></Field>
        <Field label="Label"><Input value={draft.label} onChange={e => setDraft({ ...draft, label: e.target.value })} /></Field>
        <Field label="Inches"><Input inputMode="decimal" value={draft.inches} onChange={e => setDraft({ ...draft, inches: e.target.value })} /></Field>
        <Field label="Order"><Input inputMode="numeric" value={draft.sort} onChange={e => setDraft({ ...draft, sort: e.target.value })} /></Field>
        <Button variant="primary" disabled={!draft.code || !draft.label.trim()} onClick={() => save.mutate({
          isNew: !menu.sizes.some(s => s.code === draft.code),
          s: { code: draft.code, label: draft.label.trim(), inches: draft.inches ? Number(draft.inches) : null, sort: Number(draft.sort) || 0, active: true },
        })}>Save size</Button>
      </div>
    </div>
  );
}

// ── Modifiers ──────────────────────────────────────────────────────────────
function OptionEditor({ menu, group, option, onClose }: { menu: MenuData; group: ModifierGroup; option: ModifierOption | null; onClose: () => void }) {
  const codes = ['', ...menu.sizes.filter(s => s.active).map(s => s.code)];
  const [name, setName] = useState(option?.name ?? '');
  const [active, setActive] = useState(option?.active ?? true);
  const [tbd, setTbd] = useState(option?.priceTbd ?? false);
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(codes.map(c => [c, rs(option?.prices[c] ?? 0)])));
  const save = useSave(saveModifierOption, onClose);
  return (
    <Modal title={option ? `Edit ${option.name}` : `New option in ${group.name}`} onClose={onClose}>
      <div className="stack">
        <Field label="Name"><Input value={name} maxLength={60} onChange={e => setName(e.target.value)} /></Field>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
          {codes.map(c => (
            <Field key={c || 'none'} label={c ? `Price, size ${menu.sizes.find(s => s.code === c)?.label ?? c}` : 'Price, items without size'}>
              <Input inputMode="decimal" value={prices[c] ?? ''} onChange={e => setPrices({ ...prices, [c]: e.target.value })} />
            </Field>
          ))}
        </div>
        <div className="row wrap">
          <Check label="Active" checked={active} onChange={e => setActive(e.target.checked)} />
          <Check label="PRICE_TBD" checked={tbd} onChange={e => setTbd(e.target.checked)} />
        </div>
        <Button variant="primary" size="lg" busy={save.isPending} onClick={() => save.mutate({
          id: option?.id, groupId: group.id, name, active, priceTbd: tbd, sort: option?.sort ?? group.options.length + 1,
          prices: Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, parseRupeesInput(v)])),
        })}>Save option</Button>
      </div>
    </Modal>
  );
}

function GroupEditor({ menu, group, onClose }: { menu: MenuData; group: ModifierGroup | null; onClose: () => void }) {
  const [f, setF] = useState({
    name: group?.name ?? '', minSelect: String(group?.minSelect ?? 0), maxSelect: String(group?.maxSelect ?? 0),
    categories: group?.categories ?? [], active: group?.active ?? true,
  });
  const save = useSave(saveModifierGroup, onClose);
  return (
    <Modal title={group ? `Edit ${group.name}` : 'New modifier group'} onClose={onClose}>
      <div className="stack">
        <Field label="Name"><Input value={f.name} maxLength={60} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <div className="row">
          <Field label="Choose at least"><Input inputMode="numeric" value={f.minSelect} onChange={e => setF({ ...f, minSelect: e.target.value })} /></Field>
          <Field label="Choose at most (0 = any)"><Input inputMode="numeric" value={f.maxSelect} onChange={e => setF({ ...f, maxSelect: e.target.value })} /></Field>
        </div>
        <span className="small muted">Shown for these categories</span>
        <div className="row wrap">
          {menu.categories.map(c => (
            <Check key={c.id} label={c.name} checked={f.categories.includes(c.name)}
              onChange={e => setF({ ...f, categories: e.target.checked ? [...f.categories, c.name] : f.categories.filter(x => x !== c.name) })} />
          ))}
        </div>
        <Check label="Active" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} />
        <Button variant="primary" size="lg" busy={save.isPending} onClick={() => {
          const min = Math.max(0, Math.floor(Number(f.minSelect) || 0));
          const max = Math.max(0, Math.floor(Number(f.maxSelect) || 0));
          if (max && max < min) return toastError('"At most" must be 0 or at least "at least"');
          save.mutate({ id: group?.id, name: f.name, minSelect: min, maxSelect: max, categories: f.categories, sort: group?.sort ?? menu.modifierGroups.length + 1, active: f.active });
        }}>Save group</Button>
      </div>
    </Modal>
  );
}

function ModifiersTab({ menu }: { menu: MenuData }) {
  const money = useMoney();
  const [groupEdit, setGroupEdit] = useState<ModifierGroup | null | 'new'>(null);
  const [optEdit, setOptEdit] = useState<{ group: ModifierGroup; option: ModifierOption | null } | null>(null);
  const [recipe, setRecipe] = useState<RecipeTarget | null>(null);
  const sizes = [{ code: '', label: 'All sizes' }, ...menu.sizes.filter(s => s.active)];
  return (
    <div className="stack">
      <div><Button variant="primary" size="lg" onClick={() => setGroupEdit('new')}>+ New group</Button></div>
      {menu.modifierGroups.map(g => (
        <div key={g.id} className="card stack">
          <div className="row between wrap">
            <div><h2 style={{ margin: 0 }}>{g.name} {!g.active && <span className="badge">Off</span>}</h2>
              <span className="small muted">{g.maxSelect === 1 ? 'choose one' : g.maxSelect ? `up to ${g.maxSelect}` : 'any'} · {g.categories.join(', ') || 'no category'}</span></div>
            <div className="row wrap"><Button onClick={() => setGroupEdit(g)}>Edit group</Button><Button onClick={() => setOptEdit({ group: g, option: null })}>+ Option</Button></div>
          </div>
          <Table><tbody>
            {g.options.map(o => (
              <tr key={o.id}>
                <td>{o.name} {!o.active && <span className="badge">Off</span>} {o.priceTbd && <span className="badge badge-amber">PRICE_TBD</span>}</td>
                <td className="small">{Object.entries(o.prices).map(([k, p]) => (
                  <div key={k}><strong>{k || '—'} {money(p)}</strong> · <CostText kind="extra" id={o.id} size={k} /></div>
                ))}</td>
                <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
                  <Button aria-label={`Recipe ${o.name}`} onClick={() => setRecipe({ kind: 'extra', id: o.id, name: o.name, sizes })}>Recipe</Button>
                  <Button onClick={() => setOptEdit({ group: g, option: o })}>Edit</Button>
                </div></td>
              </tr>
            ))}
          </tbody></Table>
        </div>
      ))}
      {recipe && <RecipeModal target={recipe} onClose={() => setRecipe(null)} />}
      {groupEdit && <GroupEditor menu={menu} group={groupEdit === 'new' ? null : groupEdit} onClose={() => setGroupEdit(null)} />}
      {optEdit && <OptionEditor menu={menu} group={optEdit.group} option={optEdit.option} onClose={() => setOptEdit(null)} />}
    </div>
  );
}

// ── Deals ──────────────────────────────────────────────────────────────────
function DealEditor({ menu, deal, onClose }: { menu: MenuData; deal: Deal | null; onClose: () => void }) {
  const [f, setF] = useState({
    name: deal?.name ?? '', category: deal?.category || 'Deals', price: rs(deal?.price ?? 0), available: deal?.available ?? true,
    priceTbd: deal?.priceTbd ?? false,
  });
  const [parts, setParts] = useState<DealComponentDraft[]>(() => (deal?.components ?? []).filter(c => c.active)
    .map(c => ({ id: c.id, menuItemId: c.menuItemId, category: c.category, sizeCode: c.sizeCode, qty: c.qty, label: c.label })));
  const [removed, setRemoved] = useState<number[]>([]);
  const save = useSave(saveDeal, onClose);
  const setPart = (i: number, patch: Partial<DealComponentDraft>) => setParts(parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const pickTarget = (i: number, v: string) => {
    if (v.startsWith('cat:')) { const cat = v.slice(4); setPart(i, { menuItemId: null, category: cat, label: `Any ${cat}` }); return; }
    const item = menu.items.find(x => x.id === Number(v));
    if (item) setPart(i, { menuItemId: item.id, category: null, label: item.name });
  };
  return (
    <Modal title={deal ? `Edit ${deal.name}` : 'New deal'} onClose={onClose} wide>
      <div className="stack">
        <div className="form-grid">
          <Field label="Name"><Input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Category"><Input value={f.category} onChange={e => setF({ ...f, category: e.target.value })} /></Field>
          <Field label="Deal price"><Input inputMode="decimal" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} /></Field>
        </div>
        <h3>What the deal includes</h3>
        {parts.map((p, i) => (
          <div key={i} className="form-grid">
            <Field label="Item">
              <Select value={p.menuItemId != null ? String(p.menuItemId) : `cat:${p.category ?? ''}`} onChange={e => pickTarget(i, e.target.value)}>
                <optgroup label="Any item of a category">{menu.categories.map(c => <option key={c.id} value={`cat:${c.name}`}>Any {c.name}</option>)}</optgroup>
                <optgroup label="Fixed item">{menu.items.map(it => <option key={it.id} value={it.id}>{it.name}</option>)}</optgroup>
              </Select>
            </Field>
            <Field label="Size">
              <Select value={p.sizeCode ?? ''} onChange={e => setPart(i, { sizeCode: e.target.value || null })}>
                <option value="">—</option>{menu.sizes.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}
              </Select>
            </Field>
            <Field label="Qty"><Input inputMode="numeric" value={String(p.qty)} onChange={e => setPart(i, { qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} /></Field>
            <Field label="Label on ticket"><Input value={p.label} onChange={e => setPart(i, { label: e.target.value })} /></Field>
            <Button variant="danger" aria-label="Remove part" onClick={() => { if (p.id != null) setRemoved([...removed, p.id]); setParts(parts.filter((_, j) => j !== i)); }}>✕</Button>
          </div>
        ))}
        <div><Button onClick={() => {
          const first = menu.categories[0]?.name ?? '';
          setParts([...parts, { menuItemId: null, category: first, sizeCode: null, qty: 1, label: `Any ${first}` }]);
        }}>+ Add part</Button></div>
        <div className="row wrap">
          <Check label="Available" checked={f.available} onChange={e => setF({ ...f, available: e.target.checked })} />
          <Check label="PRICE_TBD" checked={f.priceTbd} onChange={e => setF({ ...f, priceTbd: e.target.checked })} />
        </div>
        <Button variant="primary" size="lg" busy={save.isPending} onClick={() => save.mutate({
          id: deal?.id ?? Date.now(), isNew: !deal, name: f.name, category: f.category, price: parseRupeesInput(f.price),
          available: f.available, priceTbd: f.priceTbd, components: parts, removedComponentIds: removed,
        })}>Save deal</Button>
      </div>
    </Modal>
  );
}

function DealsTab({ menu }: { menu: MenuData }) {
  const money = useMoney();
  const [edit, setEdit] = useState<Deal | null | 'new'>(null);
  const retire = useSave(retireDeal);
  return (
    <div className="stack">
      <div><Button variant="primary" size="lg" onClick={() => setEdit('new')}>+ New deal</Button></div>
      <div className="card"><Table><tbody>
        {menu.deals.map(d => (
          <tr key={d.id}>
            <td><strong>{d.name}</strong> {d.priceTbd && <span className="badge badge-amber">PRICE_TBD</span>}
              <div className="small muted">{(d.components.filter(c => c.active).map(c => `${c.qty > 1 ? c.qty + '× ' : ''}${c.label}`).join(' + ')) || d.items.join(' + ')}</div></td>
            <td className="small"><strong>{money(d.price)}</strong> · <CostText kind="deal" id={d.id} size="" /></td>
            <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
              <StarButton kind="deal" id={d.id} name={d.name} on={d.favourite} />
              <Button onClick={() => setEdit(d)}>Edit</Button>
              <Button variant="danger" onClick={() => { if (window.confirm(`Remove deal ${d.name}?`)) retire.mutate(d.id); }}>Remove</Button>
            </div></td>
          </tr>
        ))}
      </tbody></Table></div>
      {edit && <DealEditor menu={menu} deal={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

export default function MenuAdminPage() {
  const menu = useMenu();
  const [tab, setTab] = useState<Tab>('items');
  const TABS: [Tab, string][] = [['items', 'Items'], ['categories', 'Categories'], ['sizes', 'Sizes'], ['modifiers', 'Modifiers'], ['deals', 'Deals']];
  return (
    <div className="stack">
      <h1>Menu</h1>
      <div className="cat-tabs" role="tablist">
        {TABS.map(([k, l]) => <Button key={k} role="tab" aria-selected={tab === k} selected={tab === k} onClick={() => setTab(k)}>{l}</Button>)}
      </div>
      <QueryState isLoading={menu.isLoading} error={menu.error} onRetry={() => void menu.refetch()}>
        {menu.data && (
          <>
            <PriceTbdBanner menu={menu.data} />
            {tab === 'items' && <ItemsTab menu={menu.data} />}
            {tab === 'categories' && <CategoriesTab menu={menu.data} />}
            {tab === 'sizes' && <SizesTab menu={menu.data} />}
            {tab === 'modifiers' && <ModifiersTab menu={menu.data} />}
            {tab === 'deals' && <DealsTab menu={menu.data} />}
          </>
        )}
      </QueryState>
    </div>
  );
}
