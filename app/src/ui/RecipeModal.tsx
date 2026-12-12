// The recipe of one menu item or extra, per size. Sizes can be filled in one
// after the other; Save writes every size that was changed.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { keys, useIngredients, useRecipes } from '../data/queries';
import { saveRecipe, type Ingredient, type RecipeLine } from '../data/stock';
import { costOf, parseQty } from '../lib/units';
import { Button } from './Button';
import { Field, Input, Select } from './Field';
import { Modal } from './Modal';
import { useMoney } from './money';
import { QueryState } from './QueryState';
import { toast } from './toast';

export interface RecipeTarget { kind: 'item' | 'extra'; id: number; name: string; sizes: { code: string; label: string }[] }
interface DraftLine { ingredientId: number; qty: string }
const toDraft = (lines: RecipeLine[] = []): DraftLine[] => lines.map(l => ({ ingredientId: l.ingredientId, qty: String(l.qty) }));

function problemOf(lines: DraftLine[]): string | null {
  if (lines.some(l => !l.ingredientId)) return 'Choose the ingredient in every line.';
  if (lines.some(l => !((parseQty(l.qty) ?? 0) > 0))) return 'Fill in every quantity (at most 3 decimals).';
  if (new Set(lines.map(l => l.ingredientId)).size !== lines.length) return 'An ingredient is in the recipe twice.';
  return null;
}

function Editor({ target, saved, ingredients, onClose }: {
  target: RecipeTarget; saved: Record<string, RecipeLine[]>; ingredients: Ingredient[]; onClose: () => void;
}) {
  const qc = useQueryClient();
  const money = useMoney();
  const [size, setSize] = useState(target.sizes[0]?.code ?? '');
  const [drafts, setDrafts] = useState<Record<string, DraftLine[]>>({});
  const linesOf = (code: string) => drafts[code] ?? toDraft(saved[code]);
  const lines = linesOf(size);
  const set = (next: DraftLine[]) => setDrafts({ ...drafts, [size]: next });
  const patch = (i: number, p: Partial<DraftLine>) => set(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const byId = new Map(ingredients.map(i => [i.id, i]));
  const labelOf = (code: string) => target.sizes.find(s => s.code === code)?.label ?? '';
  const bad = Object.keys(drafts).find(c => problemOf(drafts[c]!));
  const cost = lines.reduce((a, l) => a + costOf(parseQty(l.qty) ?? 0, byId.get(l.ingredientId)?.avgCost ?? 0), 0);
  const others = target.sizes.filter(s => s.code !== size && linesOf(s.code).length > 0);

  const save = useMutation({
    mutationFn: async () => {
      for (const [code, d] of Object.entries(drafts)) {
        await saveRecipe(target.kind, target.id, code, d.map(l => ({ ingredientId: l.ingredientId, qty: parseQty(l.qty)! })));
      }
    },
    onSuccess: () => { toast('Recipe saved ✓'); onClose(); },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.stock }),
  });

  return (
    <div className="stack">
      {target.sizes.length > 1 && (
        <div className="cat-tabs" role="tablist" aria-label="Size">
          {target.sizes.map(s => (
            <Button key={s.code} role="tab" aria-selected={s.code === size} selected={s.code === size} onClick={() => setSize(s.code)}>
              {s.label}{linesOf(s.code).length === 0 ? ' · empty' : ''}
            </Button>
          ))}
        </div>
      )}
      {target.kind === 'extra' && size === '' && <p className="small muted">Used for every size that has no recipe of its own.</p>}
      {lines.length === 0 && <p className="muted">No ingredients yet. Until there is a recipe, selling this takes nothing from the stock.</p>}
      {lines.map((l, i) => {
        const ing = byId.get(l.ingredientId);
        return (
          <div key={i} className="recipe-line" data-testid="recipe-line">
            <Select aria-label={`Ingredient ${i + 1}`} value={l.ingredientId || ''} onChange={e => patch(i, { ingredientId: Number(e.target.value) })}>
              <option value="">— ingredient —</option>
              {ingredients.filter(x => x.active || x.id === l.ingredientId).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
            <Input aria-label={`Quantity ${i + 1}`} inputMode="decimal" value={l.qty} onChange={e => patch(i, { qty: e.target.value })} />
            <span className="small">{ing?.unit ?? ''}</span>
            <span className="small muted right">{ing ? (ing.avgCost > 0 ? money(costOf(parseQty(l.qty) ?? 0, ing.avgCost)) : 'no cost') : ''}</span>
            <Button variant="danger" aria-label={`Remove line ${i + 1}`} onClick={() => set(lines.filter((_, j) => j !== i))}>✕</Button>
          </div>
        );
      })}
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <Button onClick={() => set([...lines, { ingredientId: 0, qty: '' }])}>+ Ingredient</Button>
        {lines.length === 0 && others.length > 0 && (
          <Field label="Start from another size">
            <Select value="" onChange={e => set(linesOf(e.target.value))}>
              <option value="">— copy —</option>
              {others.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}
            </Select>
          </Field>
        )}
      </div>
      <div className="total-row"><span>Recipe cost</span><span data-testid="recipe-cost">{money(cost)}</span></div>
      {bad !== undefined && <div className="small error">{labelOf(bad) && `${labelOf(bad)}: `}{problemOf(drafts[bad]!)}</div>}
      {save.error && <div className="error-box" role="alert">{save.error.message}</div>}
      <Button variant="primary" size="lg" block busy={save.isPending} disabled={bad !== undefined || !Object.keys(drafts).length} onClick={() => save.mutate()}>Save recipe</Button>
    </div>
  );
}

export function RecipeModal({ target, onClose }: { target: RecipeTarget; onClose: () => void }) {
  const recipes = useRecipes(target.kind, target.id);
  const ingredients = useIngredients();
  return (
    <Modal title={`Recipe: ${target.name}`} onClose={onClose} wide>
      <QueryState isLoading={recipes.isLoading || ingredients.isLoading} error={recipes.error ?? ingredients.error}
        onRetry={() => { void recipes.refetch(); void ingredients.refetch(); }}>
        {recipes.data && ingredients.data && (ingredients.data.length === 0
          ? <p>Add the ingredients first, on the Stock screen.</p>
          : <Editor target={target} saved={recipes.data} ingredients={ingredients.data} onClose={onClose} />)}
      </QueryState>
    </Modal>
  );
}
