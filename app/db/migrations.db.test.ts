// @vitest-environment node
import { addFactor, addSession, addUser, as, CLIENT_ONLY, createDb, openShift } from './harness';

it('all migrations apply to an empty database', async () => {
  const db = await createDb();
  const { rows } = await db.query<{ n: number }>(`select count(*)::int n from public.menu_items`);
  expect(rows[0]!.n).toBeGreaterThan(0);
  await db.close();
}, 120_000);

it('a new client: without our menu and brand, first-time setup, own menu, first sale', async () => {
  const db = await createDb(Infinity, CLIENT_ONLY);
  const value = async (sql: string) => (await db.query<{ v: unknown }>(sql)).rows[0]!.v;
  expect(await value('select count(*)::int as v from menu_items')).toBe(0);
  expect(await value('select count(*)::int as v from tables where deleted_at is null')).toBe(10);
  expect(await value(`select string_agg(t::text, ' ') as v from business_settings t`)).not.toMatch(/crave/i);

  // What the function crave-auth does with the form "First-time setup".
  expect(await value('select public.setup_needed() as v')).toBe(true);
  const id = crypto.randomUUID();
  await db.query(`insert into auth.users (id, email) values ($1, 'new@test.invalid')`, [id]);
  const setup = () => db.query(`select public.complete_setup($1, 'New Owner', 'owner', '{"name": "Other Pizza", "address": "Test road", "phone": "0300 0000000"}')`, [id]);
  await setup();
  expect(await value('select public.setup_needed() as v')).toBe(false);
  await expect(setup()).rejects.toThrow(/setup already completed/);
  expect(await value('select name as v from business_settings')).toBe('Other Pizza');

  await addFactor(db, id);
  const owner = await addSession(db, { id, username: 'owner', role: 'owner', pin: null }, 'aal2');
  await as(db, owner, `insert into menu_categories (name, updated_at) values ('Pizza', null)`);
  await as(db, owner, `insert into menu_items (id, name, cat, price, discount, available, variants, updated_at) values (1, 'Own Pizza', 'Pizza', 900, 0, true, '[]', null)`);
  const cashier = await addUser(db, 'till', 'cashier', '4826');
  await openShift(db, cashier);
  const [o] = await as<{ r: { id: string } }>(db, cashier, `select create_order(gen_random_uuid(), '{"order_type": "Takeaway", "lines": [{"itemId": 1, "qty": 2}]}') as r`);
  const [b] = await as<{ r: { total: number; status: string } }>(db, cashier, `select create_bill(gen_random_uuid(), jsonb_build_object('order_ids', jsonb_build_array($1::text)), '[{"method": "cash", "amount": 1800}]') as r`, [o!.r.id]);
  expect(b!.r).toMatchObject({ total: 1800, status: 'paid' });
  await db.close();
}, 120_000);
