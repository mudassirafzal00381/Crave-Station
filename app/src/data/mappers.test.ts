import { lineFromJson, lineToJson, menuItemFromRow, orderLabel, variantsFromJson } from './mappers';
import { addLine } from '../state/cart';

describe('mappers', () => {
  it('order line round-trips between rupees (DB) and paisa (app)', () => {
    const json = { name: 'Pizza (L)', qty: 2, price: 1500.5, desc: '', itemId: 1, size: 'L', modifiers: [{ group: 'Crust', name: 'Thin', price: 99.99 }] };
    const line = lineFromJson(json)!;
    expect(line.price).toBe(150050);
    expect(line.modifiers![0]!.price).toBe(9999);
    expect(lineToJson(line)).toEqual(json);
  });
  it('ignores junk in stored JSON', () => {
    expect(lineFromJson(null)).toBeNull();
    expect(lineFromJson({ qty: 1 })).toBeNull();
    expect(lineFromJson({ name: 'X', qty: -3, price: 'abc' })).toEqual({ name: 'X', qty: 1, price: 0 });
  });
  it('reads legacy variants and the sale-price column', () => {
    expect(variantsFromJson([{ code: 'S', label: 'Small 6"', price: 0 }, { foo: 1 }, 'x'])).toEqual([{ code: 'S', label: 'Small 6"', price: 0 }]);
    const item = menuItemFromRow({ id: 101, name: 'Tikka', cat: 'Pizzas', price: 1000, discount: 900, desc_text: null, img: '🍕', available: null,
      variants: [], price_tbd: true, favourite: true, updated_at: 't', deleted_at: null });
    expect([item.price, item.salePrice, item.available, item.priceTbd]).toEqual([100000, 90000, true, true]);
  });
  it('labels orders the legacy way', () => {
    expect(orderLabel({ orderType: 'Dine-in', tableId: 4 })).toBe('Table 4');
    expect(orderLabel({ orderType: 'Delivery', tableId: null })).toBe('Delivery');
  });
  it('cart merges the same item/size/modifiers and keeps different ones apart', () => {
    const a = { name: 'Pizza (L)', qty: 1, price: 100, modifiers: [{ name: 'Thin', price: 0 }] };
    let lines = addLine([], a);
    lines = addLine(lines, { ...a });
    lines = addLine(lines, { ...a, modifiers: [{ name: 'Stuffed', price: 0 }] });
    expect(lines.map(l => l.qty)).toEqual([2, 1]);
  });
});
