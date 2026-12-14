// @vitest-environment node
// Migrations 0028 and 0029: every price of the owner's paper menu, as the till charges it.
// These lists were read from the pictures a second time, not copied from the SQL.
import type { PGlite } from '@electric-sql/pglite';
import { addUser, as, createDb, migrationFiles, migrationSql, openShift, type TestUser } from './harness';

// Small, Medium, Large, Family; - = not on the menu.
const SIZED = `Chicken Tikka Pizza: 550 950 1300 2050
Chicken Fajita Pizza: 550 950 1300 2050
Chicken Tandoori Pizza: 550 950 1350 2100
Chicken Bar B Q Pizza: 550 1000 1350 2100
Chicken Hot & Spicy Pizza: 550 1000 1350 2100
Chicken Supreme Pizza: 600 1050 1400 2200
Chicken Mughlai Pizza: 600 1050 1500 2250
Chicken Afghani Pizza: 600 1050 1500 2250
Chicken Achari Pizza: 550 1050 1450 2200
Chicken Peri Peri Pizza: 600 1100 1450 2250
Cheese Lover Pizza: 450 850 1100 1750
Vegetable Pizza: 450 850 1100 1750
Crave Station Special Pizza: - 1200 1650 2600
Chicken Crown Crust Pizza: 650 1200 1650 2500
Chicken Gola Kabab Pizza: 650 1200 1650 2500
Chicken Lasagna Pizza: - 1200 1700 2600
Chicken Behari Pizza: 650 1150 1600 2500
Chicken Shahi Pizza: 600 1100 1500 2400
Chicken Bonfire Pizza: 600 1100 1500 2300
Chicken Special Tikka Pizza: 600 1050 1450 2400
Chicken Special Fajita Pizza: 600 1050 1450 2400
Chicken Malai Boti Pizza: 600 1050 1500 2400
Crave Station Kababish Pizza: 650 1150 1550 2500
Crave Station Extreme Kabab Crust: - 1400 1850 2800
Double Extreme Pizza: - 1500 2300 -
Alfredo Pasta: 500 - 950 -
Crispy Pasta: 500 - 950 -
Creamy Pasta: 500 - 950 -
Crave Station Special Pasta: 550 - 1050 -
Fries: 200 - 350 450
Loaded Fries: 450 - 850 -
Zinger Fries: 500 - 950 -`.split('\n').map(l => { const [name, p] = l.split(': '); return [name!, ...p!.split(' ').map(x => (x === '-' ? 0 : Number(x)))]; });
// In the order of the numbers on the paper (36 is the same Beef Burger as 90).
const SINGLE = [
  /* 28 burgers */ 320, 380, 270, 320, 300, 550, 280, 250, 300, 500, 350, 370,
  /* 41 rolls */ 300, 340, 350, 300, 250, 320, 300, 230, 180, 300, 330, 330,
  /* 57 crispy chicken */ 600, 600, 500, 400, 450, 400, 120, 80,
  /* 90 beef, water */ 500, 560, 850, 60, 120,
  /* 96 sandwiches, 106 dip and slice */ 700, 800, 300, 350, 500, 50, 60,
  /* half liter, 2 liter: the owner's message of 2026-12-13 */ 100, 210];
const DEALS = [520, 730, 1050, 870, 1700, 1400, 3300, 1650, 600, 1030, 1450, 2980, 3880, 970, 560, 930, 1130, 2980, 1050, 1700, 2950, 1150, 1980, 2700, 4000, 5200, 3580, 650];

interface Item { id: number; name: string; price: number; variants: { code: string; label: string; price: number }[] }
const order = (db: PGlite, user: TestUser, lines: unknown[]) =>
  as<{ o: { total: number } }>(db, user, 'select public.create_order(gen_random_uuid(), $1::jsonb, $2) as o', [JSON.stringify({ order_type: 'Takeaway', lines }), 'T']);

async function check(db: PGlite, cashier: TestUser) {
  const items = (await db.query<Item>('select id::int, name, price::float, variants from public.menu_items where deleted_at is null and available order by id')).rows;
  for (const [name, ...prices] of SIZED) {
    const v = items.find(i => i.name === name)!.variants;
    expect([name, ...['S', 'M', 'L', 'P'].map(c => v.find(x => x.code === c)?.price ?? 0)]).toEqual([name, ...prices]);
  }
  expect(items.filter(i => i.variants.length)).toHaveLength(SIZED.length);
  expect(items.filter(i => i.id >= 1000 && !i.variants.length).map(i => i.price)).toEqual(SINGLE);
  const deals = (await db.query<{ id: number; price: number }>('select id::int, price::float from public.deals where deleted_at is null order by id')).rows;
  expect(deals.map(d => d.price)).toEqual(DEALS);

  // The till can order every item in every size, every extra in every size, and every deal.
  const parts = (await db.query<{ deal_id: number; id: number; qty: number }>('select deal_id::int, id::int, qty from public.deal_components where category is not null')).rows;
  const extras = [['Small', 550 + 70 + 100], ['Medium', 950 + 100 + 150], ['Large', 1300 + 150 + 200], ['Family', 2050 + 150 + 200]] as const;
  const lines = [
    ...items.flatMap(i => (i.variants.length ? i.variants.map(v => ({ itemId: i.id, qty: 1, size: v.label, price: v.price })) : [{ itemId: i.id, qty: 1, price: i.price }])),
    ...extras.map(([size, price]) => ({ itemId: 1065, qty: 1, size, price, modifiers: ['Extra Cheese', 'Extra Chicken'].map(name => ({ group: 'Extra Toppings', name })) })),
    ...deals.map(d => ({ dealId: d.id, qty: 1, price: d.price,
      choices: parts.filter(c => c.deal_id === d.id).flatMap(c => Array.from({ length: c.qty }, () => ({ componentId: c.id, itemId: 1066 }))) })),
  ];
  for (let i = 0; i < lines.length; i += 40) {
    const some = lines.slice(i, i + 40);
    expect(Number((await order(db, cashier, some))[0]!.o.total)).toBe(some.reduce((a, l) => a + l.price, 0));
  }
  // Without a price nothing is sold, and the old menu is gone.
  for (const itemId of [1211, 211]) await expect(order(db, cashier, [{ itemId, qty: 1 }])).rejects.toThrow(/not on the menu/);
}

const newMenu = async (db: PGlite) => {
  for (const f of migrationFiles().filter(x => x >= '0028' && x < '003')) await db.exec(`begin; ${migrationSql(f)}; commit;`);
};

it('on the live database of today (0012), and after all later migrations', async () => {
  const db = await createDb(12);
  const cashier = await addUser(db, 'cashier1', 'cashier', '4822');
  const files = migrationFiles();
  await newMenu(db);
  await check(db, cashier);
  for (const f of [...files.filter(x => x > '0013' && x < '0028'), ...files.filter(x => x >= '003')]) await db.exec(`begin; ${migrationSql(f)}; commit;`);
  await openShift(db, cashier);
  await check(db, cashier);
}, 200_000);

it('on a database that has every other migration already', async () => {
  const db = await createDb(27);
  await newMenu(db);
  const cashier = await addUser(db, 'cashier1', 'cashier', '4822');
  await openShift(db, cashier);
  await check(db, cashier);
}, 200_000);
