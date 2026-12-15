// What the kitchen should know about one item: the usual wishes as buttons, the rest typed.
// Nothing that costs money: extras with a price (Extra Cheese) are in the groups of the item.
import { hasWish, KITCHEN_WISHES, NOTE_LENGTH, toggleWish } from '../lib/kitchenNote';
import { Button } from './Button';
import { Field, Input } from './Field';

export function KitchenNote({ value, autoFocus, onChange }: { value: string; autoFocus?: boolean; onChange: (note: string) => void }) {
  return (
    <div className="stack">
      <strong id="kitchen-wishes">Instructions for the kitchen</strong>
      <div className="option-grid" role="group" aria-labelledby="kitchen-wishes">
        {KITCHEN_WISHES.map(w => {
          const on = hasWish(value, w);
          return <Button key={w} selected={on} onClick={() => onChange(toggleWish(value, w))}>{on ? '✓ ' : ''}{w}</Button>;
        })}
      </div>
      <Field label="Note for the kitchen (optional)"><Input value={value} maxLength={NOTE_LENGTH} autoFocus={autoFocus} placeholder="anything else" onChange={e => onChange(e.target.value)} /></Field>
    </div>
  );
}
