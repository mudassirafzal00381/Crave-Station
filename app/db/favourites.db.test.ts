// @vitest-environment node
// Migration 0030: the star of an item or deal. Managers change it, the till reads it.
import { addUser, as, createDb } from './harness';

it('a manager marks favourites; a cashier only sees them', async () => {
  const db = await createDb();
  const manager = await addUser(db, 'manager1', 'manager', '4821'), cashier = await addUser(db, 'cashier1', 'cashier', '4822');
  for (const t of ['menu_items', 'deals']) {
    const [row] = (await db.query<{ id: number }>(`select id from ${t} where available order by id limit 1`)).rows;
    expect((await db.query(`select 1 from ${t} where favourite`)).rows).toEqual([]);
    const mark = `update ${t} set favourite = true where id = $1 returning favourite`;
    // What the app sends (setFavourite in src/data/api.ts).
    expect(await as(db, cashier, mark, [row!.id]).catch(() => [])).toEqual([]);
    expect(await as(db, manager, mark, [row!.id])).toEqual([{ favourite: true }]);
    expect(await as(db, cashier, `select id from ${t} where favourite`)).toEqual([{ id: row!.id }]);
  }
}, 120_000);
