// The usual wishes of customers; they are kept in the note of the line: "Spicy, Without onion".
export const KITCHEN_WISHES = ['Spicy', 'Less spicy', 'Without onion', 'Without tomato', 'Without mayo', 'Without ketchup', 'Well done', 'Cut in slices'];
export const NOTE_LENGTH = 120;

const parts = (note: string) => note.split(',').map(p => p.trim()).filter(Boolean);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const hasWish = (note: string, wish: string) => parts(note).some(p => same(p, wish));

/** Takes the wish out, or adds it at the end; what was typed stays. A note that would get too long stays as it is. */
export function toggleWish(note: string, wish: string): string {
  const list = parts(note);
  if (hasWish(note, wish)) return list.filter(p => !same(p, wish)).join(', ');
  // Spicy and less spicy cannot both be meant.
  const other = wish === 'Spicy' ? 'Less spicy' : wish === 'Less spicy' ? 'Spicy' : '';
  const next = [...list.filter(p => !same(p, other)), wish].join(', ');
  return next.length > NOTE_LENGTH ? note : next;
}
