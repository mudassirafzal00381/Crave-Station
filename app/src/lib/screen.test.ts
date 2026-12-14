import { nextBox } from './arrows';
import { explain } from './errors';

// Two rows of three tiles and a last row with one.
const boxes = [[0, 0], [110, 0], [220, 0], [0, 60], [110, 60], [220, 60], [0, 120]].map(([left, top]) => ({ left: left!, top: top!, width: 100, height: 50 }));
it('arrow keys go to the next tile and stop at the edge', () => {
  const go = (from: number, key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown') => nextBox(boxes, from, key);
  expect([go(0, 'ArrowRight'), go(0, 'ArrowDown'), go(4, 'ArrowUp'), go(4, 'ArrowLeft'), go(3, 'ArrowDown')]).toEqual([1, 3, 1, 3, 6]);
  expect([go(2, 'ArrowRight'), go(0, 'ArrowUp'), go(6, 'ArrowRight')]).toEqual([-1, -1, -1]);
  expect([go(-1, 'ArrowDown'), nextBox([], -1, 'ArrowDown')]).toEqual([0, -1]);
});

it('problems are told in plain English with what to do, never in the words of the database', () => {
  expect(explain(new Error('No shift is open on Main counter'))).toBe('No shift is open on Main counter — Open the shift first.');
  expect(explain(new Error('new row violates row-level security policy'))).toBe('Something went wrong. Please try again.');
  expect(explain(new TypeError('Failed to fetch'))).toMatch(/Something went wrong/);
  expect(explain('Choose a table')).toBe('Choose a table');
});
