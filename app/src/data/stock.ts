// Ingredients, recipes, stock and costs (owner / manager). The database shows
// nobody else a row (RLS) and refuses everybody else's writes (migration 0015).
// Stock is the sum of the ledger: it is never set, only moved.
import type { Json } from '../lib/database.types';
import { deviceLabel } from '../lib/device';
import type { ImportKind, ImportRow } from '../lib/csv';
import { toPaisa, toRupees } from '../lib/money';
import { check } from '../lib/supabase';
import { costPerBase, unitOf, type Unit } from '../lib/units';
import { call, client } from './api';

export type StockStatus = 'ok' | 'low' | 'negative';
export interface Ingredient {
  id: number; name: string; unit: Unit; category: string; minLevel: number; active: boolean; stock: number; status: StockStatus;
  /** Rupees per base unit, up to 6 decimals; show it with costPerBig(). */
  avgCost: number;
}

export const ENTRY_TYPES = ['purchase', 'count_correction', 'wastage', 'expired', 'damaged', 'staff_meal', 'complimentary', 'adjustment'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];
export const MOVE_LABEL: Record<EntryType | 'sale' | 'sale_reversal', string> = {
  purchase: 'Bought', count_correction: 'Counted', wastage: 'Wasted', expired: 'Expired', damaged: 'Damaged', staff_meal: 'Staff meal',
  complimentary: 'Given free', adjustment: 'Correction (+ or −)', sale: 'Sold', sale_reversal: 'Sale taken back',
};

export interface StockMove { id: number; type: keyof typeof MOVE_LABEL; qty: number; reason: string; userName: string; createdAt: string }
export interface StockGap { name: string; size: string; reason: 'no_recipe' | 'not_chosen'; qty: number; lastSold: string }

export type CostKind = 'item' | 'extra' | 'deal';
export interface CostRow {
  kind: CostKind; refId: number; size: string; cost: number; foodCostPercent: number | null; margin: number | null;
  complete: boolean; noCost: number; estimate: boolean;
}
export const costKey = (kind: CostKind, id: number, size: string) => `${kind}:${id}:${size}`;

export async function fetchIngredients(): Promise<Ingredient[]> {
  return check(await client().from('stock_levels').select('*').order('name')).map(r => ({
    id: Number(r.id), name: r.name ?? '', unit: unitOf(r.unit), category: r.category ?? '', minLevel: Number(r.min_level), active: r.active !== false,
    stock: Number(r.stock), status: (r.status ?? 'ok') as StockStatus, avgCost: Number(r.avg_cost),
  }));
}

export async function saveIngredient(i: { id?: number; name: string; unit: Unit; category: string; minLevel: number; active: boolean; cost?: number }): Promise<void> {
  await call('save_ingredient', {
    p_device: deviceLabel(),
    p_ingredient: {
      id: i.id ?? null, name: i.name, unit: i.unit, category: i.category, min_level: i.minLevel, active: i.active,
      // Left out when not changed: the saved average has more decimals than the screen.
      ...(i.cost === undefined ? {} : { avg_cost: costPerBase(i.cost, i.unit) }),
    },
  });
}

/** qty in the base unit; totalCost (paisa) only for a purchase. Returns the stock afterwards. */
export async function recordStock(e: { key: string; ingredientId: number; type: EntryType; qty: number; reason: string; totalCost?: number }): Promise<number> {
  return Number(await call('record_stock', {
    p_key: e.key, p_ingredient_id: e.ingredientId, p_type: e.type, p_qty: e.qty, p_reason: e.reason,
    p_total_cost: e.totalCost ? toRupees(e.totalCost) : null, p_device: deviceLabel(),
  }));
}

export async function fetchMoves(ingredientId: number): Promise<StockMove[]> {
  return check(await client().from('stock_ledger').select('*').eq('ingredient_id', ingredientId).order('id', { ascending: false }).limit(100)).map(r => ({
    id: r.id, type: r.type as StockMove['type'], qty: Number(r.qty_delta), reason: r.reason, userName: r.user_name, createdAt: r.created_at,
  }));
}

export async function fetchGaps(): Promise<StockGap[]> {
  return check(await client().from('stock_gap_summary').select('*').order('last_sold', { ascending: false }).limit(200)).map(r => ({
    name: r.item_name ?? '', size: r.size_code ?? '', reason: r.reason as StockGap['reason'], qty: Number(r.qty), lastSold: r.last_sold ?? '',
  }));
}

export async function fetchCosts(): Promise<Map<string, CostRow>> {
  const rows = check(await client().from('menu_costs').select('*')).map((r): CostRow => ({
    kind: r.kind as CostKind, refId: Number(r.ref_id), size: r.size_code ?? '', cost: toPaisa(r.cost),
    foodCostPercent: r.food_cost_percent == null ? null : Number(r.food_cost_percent), margin: r.margin == null ? null : toPaisa(r.margin),
    complete: !!r.complete, noCost: r.no_cost ?? 0, estimate: !!r.estimate,
  }));
  return new Map(rows.map(r => [costKey(r.kind, r.refId, r.size), r]));
}

export interface RecipeLine { ingredientId: number; qty: number }
/** Every saved recipe of one item or extra, per size code. */
export async function fetchRecipes(kind: 'item' | 'extra', id: number): Promise<Record<string, RecipeLine[]>> {
  const rows = kind === 'item'
    ? check(await client().from('recipes').select('*').eq('menu_item_id', id).order('ingredient_id'))
    : check(await client().from('modifier_recipes').select('*').eq('option_id', id).order('ingredient_id'));
  const out: Record<string, RecipeLine[]> = {};
  for (const r of rows) (out[r.size_code] ??= []).push({ ingredientId: Number(r.ingredient_id), qty: Number(r.qty) });
  return out;
}

export async function saveRecipe(kind: 'item' | 'extra', id: number, size: string, lines: RecipeLine[]): Promise<void> {
  await call('save_recipe', {
    p_kind: kind, p_target: id, p_size: size, p_lines: lines.map(l => ({ ingredient_id: l.ingredientId, qty: l.qty })), p_device: deviceLabel(),
  });
}

export interface ImportResult { errors: { row: number; message: string }[]; created: number; updated: number; recipes: number }
/** apply false = only check. With any error nothing is saved. */
export async function importStockFile(kind: ImportKind, rows: ImportRow[], apply: boolean): Promise<ImportResult> {
  return (await call('import_stock_file', { p_kind: kind, p_rows: rows as unknown as Json, p_apply: apply, p_device: deviceLabel() })) as ImportResult;
}
