import { hasWish, toggleWish } from './kitchenNote';

describe('instructions for the kitchen', () => {
  it('adds and removes a wish, and keeps what was typed', () => {
    expect(toggleWish('', 'Spicy')).toBe('Spicy');
    expect(toggleWish('for a child, spicy', 'Without onion')).toBe('for a child, spicy, Without onion');
    expect(toggleWish('for a child, spicy, Without onion', 'Spicy')).toBe('for a child, Without onion');
    expect(hasWish('not spicy', 'Spicy')).toBe(false);
  });
  it('spicy and less spicy take each other out', () => expect(toggleWish('Spicy, Well done', 'Less spicy')).toBe('Well done, Less spicy'));
  it('never longer than the field', () => expect(toggleWish('x'.repeat(118), 'Spicy')).toBe('x'.repeat(118)));
});
