// Stock (owner / manager): what is there, what is running out, stock entries,
// items sold without a recipe, and the CSV import. Sales are deducted by the
// database when a bill is paid; here only the other movements are entered.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { newKey } from '../data/api';
import { keys, useGaps, useIngredients, useMenu, useMoves } from '../data/queries';
import { ENTRY_TYPES, importStockFile, MOVE_LABEL, recordStock, saveIngredient, type EntryType, type Ingredient } from '../data/stock';
import { dateTimeText } from '../lib/businessDate';
import { COLUMNS, downloadCsv, emptyTemplate, menuTemplate, readImport, type ImportKind, type ImportRow } from '../lib/csv';
import { parseRupeesInput, toRupees } from '../lib/money';
import { bigUnit, costPerBig, formatQty, inputUnits, parseQty, UNIT_LABEL, UNITS, type Unit } from '../lib/units';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Check, Field, Input, Select } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { useMoney } from '../ui/money';
import { QueryState } from '../ui/QueryState';
import { toast } from '../ui/toast';

const useStockSave = <T,>(fn: (v: T) => Promise<unknown>, done: () => void) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { toast('Saved ✓'); done(); void qc.invalidateQueries({ queryKey: keys.stock }); },
  });
};

/** A quantity with its unit (kg or g). value is null while nothing valid is typed. */
function QtyFields({ unit, label, negative, text, factor, onChange }: {
  unit: Unit; label: string; negative?: boolean; text: string; factor: number; onChange: (text: string, factor: number) => void;
}) {
  return (
    <div className="row" style={{ alignItems: 'end' }}>
      <div className="grow"><Field label={label}><Input inputMode={negative ? 'text' : 'decimal'} value={text} onChange={e => onChange(e.target.value, factor)} /></Field></div>
      <Select aria-label="Unit" style={{ width: 110 }} value={factor} onChange={e => onChange(text, Number(e.target.value))}>
        {inputUnits(unit).map(([n, f]) => <option key={n} value={f}>{n}</option>)}
      </Select>
    </div>
  );
}

function IngredientModal({ ingredient: i, categories, onClose }: { ingredient: Ingredient | null; categories: string[]; onClose: () => void }) {
  const oldCost = i && i.avgCost > 0 ? String(toRupees(costPerBig(i.avgCost, i.unit))) : '';
  const [f, setF] = useState({ name: i?.name ?? '', unit: i?.unit ?? ('g' as Unit), category: i?.category ?? '', cost: oldCost, active: i?.active ?? true });
  const firstFactor = inputUnits(i?.unit ?? 'g')[0]![1];
  const [min, setMin] = useState({ text: i?.minLevel ? String(i.minLevel / firstFactor) : '', factor: firstFactor });
  const minLevel = min.text.trim() === '' ? 0 : parseQty(min.text, min.factor);
  const save = useStockSave(saveIngredient, onClose);
  return (
    <Modal title={i ? `Edit ${i.name}` : 'New ingredient'} onClose={onClose}>
      <div className="stack">
        <Field label="Name (food or packaging)"><Input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Measured in">
          <Select value={f.unit} onChange={e => { const unit = e.target.value as Unit; setF({ ...f, unit }); setMin({ ...min, factor: inputUnits(unit)[0]![1] }); }}>
            {UNITS.map(u => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
          </Select>
        </Field>
        <Field label="Category (optional)"><Input list="stock-categories" value={f.category} maxLength={60} onChange={e => setF({ ...f, category: e.target.value })} /></Field>
        <datalist id="stock-categories">{categories.map(c => <option key={c} value={c} />)}</datalist>
        <QtyFields unit={f.unit} label="Warn me at or below" text={min.text} factor={min.factor} onChange={(text, factor) => setMin({ text, factor })} />
        <Field label={`Average cost per ${f.unit === 'pcs' ? 'piece' : bigUnit(f.unit)}`}><Input inputMode="decimal" value={f.cost} onChange={e => setF({ ...f, cost: e.target.value })} /></Field>
        {i && <Check label="In use" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} />}
        {save.error && <div className="error-box" role="alert">{save.error.message}</div>}
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!f.name.trim() || minLevel === null}
          onClick={() => save.mutate({
            id: i?.id, name: f.name.trim(), unit: f.unit, category: f.category, minLevel: minLevel!, active: f.active,
            cost: i && f.cost === oldCost && f.unit === i.unit ? undefined : parseRupeesInput(f.cost),
          })}>Save ingredient</Button>
      </div>
    </Modal>
  );
}

function EntryModal({ ingredient: i, onClose }: { ingredient: Ingredient; onClose: () => void }) {
  const money = useMoney();
  const [key] = useState(newKey);
  const [type, setType] = useState<EntryType>('purchase');
  const [qty, setQty] = useState({ text: '', factor: inputUnits(i.unit)[0]![1] });
  const [price, setPrice] = useState('');
  const [reason, setReason] = useState('');
  const base = parseQty(qty.text, qty.factor, type === 'adjustment');
  const total = parseRupeesInput(price);
  const okQty = base !== null && (type === 'count_correction' ? base >= 0 : base !== 0);
  const after = !okQty ? null : type === 'count_correction' ? base : type === 'purchase' || type === 'adjustment' ? i.stock + base : i.stock - base;
  const save = useStockSave(recordStock, onClose);
  return (
    <Modal title={`Stock entry: ${i.name}`} onClose={onClose}>
      <div className="stack">
        <p className="muted">In stock now: <strong>{formatQty(i.stock, i.unit)}</strong></p>
        <Field label="What happened">
          <Select value={type} onChange={e => setType(e.target.value as EntryType)}>
            {ENTRY_TYPES.map(t => <option key={t} value={t}>{MOVE_LABEL[t]}</option>)}
          </Select>
        </Field>
        <QtyFields unit={i.unit} label={type === 'count_correction' ? 'Counted quantity' : type === 'adjustment' ? 'Quantity (with − to take away)' : 'Quantity'}
          negative={type === 'adjustment'} text={qty.text} factor={qty.factor} onChange={(text, factor) => setQty({ text, factor })} />
        {type === 'purchase' && (
          <>
            <Field label="Total price paid (optional)"><Input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></Field>
            {okQty && total > 0 && <p className="small muted">{money(Math.round((total / base) * (i.unit === 'pcs' ? 1 : 1000)))} per {bigUnit(i.unit)}. The average cost is updated.</p>}
          </>
        )}
        <Field label={type === 'purchase' ? 'Note (optional)' : 'Reason'}><Input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} /></Field>
        {after !== null && <p>Stock after this: <strong data-testid="stock-after">{formatQty(after, i.unit)}</strong></p>}
        {save.error && <div className="error-box" role="alert">{save.error.message}</div>}
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!okQty || (type !== 'purchase' && !reason.trim())}
          onClick={() => save.mutate({ key, ingredientId: i.id, type, qty: base!, reason: reason.trim(), totalCost: type === 'purchase' && total > 0 ? total : undefined })}>
          Save entry
        </Button>
        <p className="small muted">An entry cannot be changed later. A mistake is corrected with a new entry.</p>
      </div>
    </Modal>
  );
}

function HistoryModal({ ingredient: i, onClose }: { ingredient: Ingredient; onClose: () => void }) {
  const moves = useMoves(i.id);
  const brand = useBrand();
  return (
    <Modal title={`History: ${i.name}`} onClose={onClose} wide>
      <QueryState isLoading={moves.isLoading} error={moves.error} onRetry={() => void moves.refetch()}>
        {(moves.data ?? []).length === 0 ? <p className="muted">Nothing has moved yet.</p> : (
          <div style={{ overflowX: 'auto' }}><table className="list">
            <thead><tr><th>When</th><th>What</th><th className="right">Quantity</th><th>Reason</th><th>By</th></tr></thead>
            <tbody>{moves.data!.map(m => (
              <tr key={m.id} data-testid="stock-move">
                <td className="small">{dateTimeText(new Date(m.createdAt), brand.timezone)}</td><td>{MOVE_LABEL[m.type]}</td>
                <td className="right">{m.qty > 0 ? '+' : ''}{formatQty(m.qty, i.unit)}</td><td className="small">{m.reason}</td><td className="small">{m.userName}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </QueryState>
    </Modal>
  );
}

const BADGE = { ok: ['badge-green', 'OK'], low: ['badge-amber', 'Low'], negative: ['badge-red', 'Below zero'] } as const;

function LevelsTab({ list }: { list: Ingredient[] }) {
  const money = useMoney();
  const [search, setSearch] = useState('');
  const [alertsOnly, setAlertsOnly] = useState(false);
  const [modal, setModal] = useState<{ kind: 'edit' | 'entry' | 'history'; ingredient: Ingredient } | 'new' | null>(null);
  const close = () => setModal(null);
  const q = search.trim().toLowerCase();
  const shown = list.filter(i => (!q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)) && (!alertsOnly || (i.active && i.status !== 'ok')));
  const categories = [...new Set(list.map(i => i.category).filter(Boolean))].sort();
  return (
    <div className="stack">
      <div className="row wrap">
        <Button variant="primary" size="lg" onClick={() => setModal('new')}>+ New ingredient</Button>
        <div className="grow"><Input type="search" placeholder="Search ingredient or category…" aria-label="Search ingredients" value={search} onChange={e => setSearch(e.target.value)} /></div>
        <Check label="Only low or below zero" checked={alertsOnly} onChange={e => setAlertsOnly(e.target.checked)} />
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        {list.length === 0 ? <p className="muted">No ingredients yet. Add them here, or load a file under Import.</p> : shown.length === 0 ? <p className="muted">Nothing found.</p> : (
          <table className="list">
            <thead><tr><th>Ingredient</th><th className="right">In stock</th><th>Status</th><th className="right">Warn at</th><th className="right">Average cost</th><th /></tr></thead>
            <tbody>{shown.map(i => (
              <tr key={i.id} data-testid="ingredient-row">
                <td><strong>{i.name}</strong>{!i.active && <span className="badge" style={{ marginLeft: 6 }}>Not in use</span>}<div className="small muted">{i.category}</div></td>
                <td className="right"><strong>{formatQty(i.stock, i.unit)}</strong></td>
                <td><span className={`badge ${BADGE[i.status][0]}`}>{BADGE[i.status][1]}</span></td>
                <td className="right small">{i.minLevel > 0 ? formatQty(i.minLevel, i.unit) : '—'}</td>
                <td className="right small">{i.avgCost > 0 ? `${money(costPerBig(i.avgCost, i.unit))} / ${i.unit === 'pcs' ? 'pc' : bigUnit(i.unit)}` : <span className="badge badge-amber">No cost</span>}</td>
                <td><div className="row" style={{ justifyContent: 'flex-end' }}>
                  <Button onClick={() => setModal({ kind: 'entry', ingredient: i })}>Stock entry</Button>
                  <Button variant="ghost" onClick={() => setModal({ kind: 'history', ingredient: i })}>History</Button>
                  <Button variant="ghost" onClick={() => setModal({ kind: 'edit', ingredient: i })}>Edit</Button>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {modal === 'new' && <IngredientModal ingredient={null} categories={categories} onClose={close} />}
      {modal && modal !== 'new' && modal.kind === 'edit' && <IngredientModal ingredient={modal.ingredient} categories={categories} onClose={close} />}
      {modal && modal !== 'new' && modal.kind === 'entry' && <EntryModal ingredient={modal.ingredient} onClose={close} />}
      {modal && modal !== 'new' && modal.kind === 'history' && <HistoryModal ingredient={modal.ingredient} onClose={close} />}
    </div>
  );
}

function GapsTab() {
  const gaps = useGaps();
  const brand = useBrand();
  return (
    <section className="card stack" aria-label="Sold without a recipe" style={{ overflowX: 'auto' }}>
      <p className="muted">These were sold, but nothing was taken from the stock. Add the recipe (Menu), then count the stock once: earlier sales are not deducted afterwards.</p>
      <QueryState isLoading={gaps.isLoading} error={gaps.error} onRetry={() => void gaps.refetch()}>
        {(gaps.data ?? []).length === 0 ? <p>Nothing. Every sale had a recipe.</p> : (
          <table className="list">
            <thead><tr><th>Item</th><th>Size</th><th className="right">Sold</th><th>Why</th><th>Last sold</th></tr></thead>
            <tbody>{gaps.data!.map(g => (
              <tr key={`${g.name}|${g.size}|${g.reason}`} data-testid="gap-row">
                <td>{g.name}</td><td>{g.size}</td><td className="right">{g.qty}</td>
                <td className="small">{g.reason === 'no_recipe' ? 'No recipe' : 'Cashier did not choose the item'}</td>
                <td className="small">{dateTimeText(new Date(g.lastSold), brand.timezone)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}

const IMPORT_HELP: Record<ImportKind, { title: string; text: string }> = {
  ingredients: {
    title: '1. Ingredients and packaging',
    text: 'One line per ingredient. Unit: g, kg, ml, litre or pcs. Numbers count in the unit of the line (kg: cost per kg). An empty cell keeps what is already saved. Opening stock only counts the first time.',
  },
  recipes: {
    title: '2. Recipes',
    text: 'One line per ingredient of a recipe. Type: item or extra. Size: S, M, L, P or Small, Medium, Large, Party; empty for items without sizes. A recipe in the file replaces the saved one; the others stay.',
  },
};

function ImportCard({ kind }: { kind: ImportKind }) {
  const qc = useQueryClient();
  const menu = useMenu();
  const [file, setFile] = useState<{ name: string; rows: ImportRow[] } | null>(null);
  const checkFile = useMutation({
    mutationFn: async (f: File) => {
      setFile(null);
      const rows = readImport(kind, await f.text());
      const result = await importStockFile(kind, rows, false);
      setFile({ name: f.name, rows });
      return result;
    },
  });
  const apply = useMutation({
    mutationFn: () => importStockFile(kind, file!.rows, true),
    onSuccess: r => {
      if (r.errors.length) { toast('Nothing saved: check the file again'); checkFile.reset(); } else toast('File saved ✓');
      setFile(null);
      void qc.invalidateQueries({ queryKey: keys.stock });
    },
  });
  const r = checkFile.data;
  const what = !r ? '' : kind === 'ingredients' ? `${r.created} new, ${r.updated} already saved (will be updated)` : `${r.recipes} recipe(s) will be saved`;
  return (
    <section className="card stack" aria-label={IMPORT_HELP[kind].title}>
      <h2>{IMPORT_HELP[kind].title}</h2>
      <p className="small muted">{IMPORT_HELP[kind].text}</p>
      <p className="small">Columns: <code>{COLUMNS[kind].join(', ')}</code></p>
      <div className="row wrap">
        <Button onClick={() => downloadCsv(`${kind}-template.csv`, emptyTemplate(kind))}>Download empty template</Button>
        {kind === 'recipes' && <Button disabled={!menu.data} onClick={() => downloadCsv('recipes-my-menu.csv', menuTemplate(menu.data!))}>Download template with my menu</Button>}
      </div>
      <Field label="Choose the filled CSV file">
        <input className="input" type="file" accept=".csv,text/csv" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; apply.reset(); if (f) checkFile.mutate(f); }} />
      </Field>
      {checkFile.isPending && <p className="muted">Checking…</p>}
      {(checkFile.error ?? apply.error) && <div className="error-box" role="alert">{(checkFile.error ?? apply.error)!.message}</div>}
      {file && r && (r.errors.length > 0 ? (
        <div className="error-box" role="alert">
          <strong>{r.errors.length} line(s) of {file.name} need correcting. Nothing was saved.</strong>
          <ul>{r.errors.slice(0, 50).map((e, i) => <li key={i}>Line {e.row}: {e.message}</li>)}</ul>
          {r.errors.length > 50 && <p>… and {r.errors.length - 50} more.</p>}
        </div>
      ) : (
        <div className="banner stack">
          <span><strong>{file.name}</strong> is correct: {what}.</span>
          <Button variant="primary" size="lg" busy={apply.isPending} onClick={() => apply.mutate()}>Save this file</Button>
        </div>
      ))}
    </section>
  );
}

type Tab = 'levels' | 'gaps' | 'import';

export default function StockPage() {
  const ingredients = useIngredients();
  const [tab, setTab] = useState<Tab>('levels');
  const list = ingredients.data ?? [];
  const count = (s: string) => list.filter(i => i.active && i.status === s).length;
  const [negative, low] = [count('negative'), count('low')];
  const TABS: [Tab, string][] = [['levels', 'Stock'], ['gaps', 'Sold without recipe'], ['import', 'Import']];
  return (
    <div className="stack">
      <h1>Stock</h1>
      {negative > 0 && <div className="error-box" role="alert">{negative} ingredient(s) below zero: more was sold than entered. Enter the purchase or count again.</div>}
      {low > 0 && <div className="banner" role="status">{low} ingredient(s) running low.</div>}
      <div className="cat-tabs" role="tablist">
        {TABS.map(([k, l]) => <Button key={k} role="tab" aria-selected={tab === k} selected={tab === k} onClick={() => setTab(k)}>{l}</Button>)}
      </div>
      {tab === 'levels' && (
        <QueryState isLoading={ingredients.isLoading} error={ingredients.error} onRetry={() => void ingredients.refetch()}><LevelsTab list={list} /></QueryState>
      )}
      {tab === 'gaps' && <GapsTab />}
      {tab === 'import' && <><ImportCard kind="ingredients" /><ImportCard kind="recipes" /></>}
    </div>
  );
}
