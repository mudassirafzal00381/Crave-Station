// @vitest-environment node
// Phase 8 rules on a real Postgres with this repo's migrations: kitchen tickets
// per station, statuses, CANCEL tickets, the print queue, and a kitchen account
// that can read no price. All names and amounts are made up.
import type { PGlite } from '@electric-sql/pglite';
import { addUser, as, createDb, openShift, type TestUser } from './harness';

let db: PGlite;
let owner: TestUser, manager: TestUser, ali: TestUser, kitchen: TestUser;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const uuid = () => crypto.randomUUID();
const rpc = async (u: TestUser | null, fn: string, args: Row = {}): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const keys = Object.keys(args);
  const val = (v: unknown) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v);
  return (await as<{ r: unknown }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k]))))[0]!.r;
};
const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;

const pizza = { itemId: 9001, name: 'x', qty: 1, price: 900, modifiers: [{ group: 'Extras', name: 'Extra Cheese', price: 100 }] };
const fries = { itemId: 9002, name: 'x', qty: 3, price: 250 };
const cola = { itemId: 9003, name: 'x', qty: 2, price: 100 };
const deal = { dealId: 9301, name: 'x', qty: 1, price: 1200, desc: 'Test Pizza + 2× Test Fries' };

const order = (over: Row = {}) => rpc(ali, 'create_order', { p_key: uuid(), p_device: 'Counter', p_order: { order_type: 'Takeaway', lines: [pizza, fries], ...over } });
const board = (orderId: string, u = kitchen) => as<Row>(db, u, 'select * from kitchen_board where order_id = $1 order by station_id nulls last', [orderId]);
const move = (id: number, status: string, u = kitchen) => rpc(u, 'set_ticket_status', { p_ticket_id: id, p_status: status, p_device: 'Kitchen tab' });
const prints = (orderId: string) => all('select * from kitchen_print_list where order_id = $1 order by id', [orderId]);
const pay = (orderId: string, amount: number) =>
  rpc(ali, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [orderId] }, p_payments: JSON.stringify([{ method: 'cash', amount }]) });
const cancel = async (orderId: string, items: Row[] | null) => {
  const a = await rpc(ali, 'request_approval', { p_approver: manager.id, p_pin: manager.pin, p_action: 'cancel', p_target: orderId, p_max_amount: 0 });
  await rpc(ali, 'cancel_order_items', { p_key: uuid(), p_order_id: orderId, p_items: items && JSON.stringify(items), p_reason_code: 'customer_changed',
    p_reason_text: '', p_approval: a.approval_id });
};
const itemId = async (orderId: string, name: string) => (await all('select id from order_items where order_id = $1 and name = $2', [orderId, name]))[0]!.id as number;
const orderRow = async (id: string) => (await all('select status, kitchen_started_at, deleted_at from orders where id = $1', [id]))[0]!;

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  manager = await addUser(db, 'manager1', 'manager', '4321');
  ali = await addUser(db, 'ali', 'cashier', '1111');
  kitchen = await addUser(db, 'kitchen1', 'kitchen', '3333');
  await db.exec(`
    insert into public.menu_categories (id, name, updated_at) values (9901, 'TPizza', null), (9902, 'TFry', null), (9903, 'TDrinks', null);
    insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at) values
      (9001, 'Test Pizza', 'TPizza', 800, 0, true, '[]', null), (9002, 'Test Fries', 'TFry', 250, 0, true, '[]', null), (9003, 'Test Cola', 'TDrinks', 100, 0, true, '[]', null);
    insert into public.deals (id, name, category, price, available, items, updated_at) values (9301, 'Family', 'Deals', 1200, true, '[]', null);
    insert into public.deal_components (deal_id, menu_item_id, category, qty, label, sort) values (9301, null, 'TPizza', 1, 'Any pizza', 0), (9301, 9002, null, 2, 'Test Fries', 1);
    with g as (insert into public.modifier_groups (name, min_select, max_select, categories, sort) values ('Extras', 0, 1, '{TPizza}', 99) returning id),
         o as (insert into public.modifier_options (group_id, name, sort) select id, 'Extra Cheese', 1 from g returning id)
    insert into public.modifier_option_prices (option_id, size_code, price) select id, '', 100 from o;`);
  await openShift(db, ali);
}, 120_000);
afterAll(() => db?.close());

describe('kitchen tickets', () => {
  it('an order makes one ticket with everything the kitchen needs', async () => {
    const o = await order({ order_type: 'Dine-in', table_id: 3, note: 'less spicy' });
    const [t, ...rest] = await board(o.id);
    expect(rest).toEqual([]);
    expect(t).toMatchObject({ status: 'new', order_type: 'Dine-in', table_id: 3, note: 'less spicy', waiter: 'ALI', station_name: '', is_add_on: false,
      items: [{ name: 'Test Pizza', qty: 1, cancelled: 0, modifiers: ['Extra Cheese'], details: '' }, { name: 'Test Fries', qty: 3, cancelled: 0, modifiers: [], details: '' }] });
    expect(t!.age_seconds).toBeLessThan(5);
    expect((await board((await order()).id))[0]!.day_no).toBe(t!.day_no + 1);
    expect(await prints(o.id)).toMatchObject([{ kind: 'kot', duplicate: false, printed_at: null, lines: [{ name: 'Test Pizza', qty: 1 }, { name: 'Test Fries', qty: 3 }] }]);
  });

  it('keeps the right customer details for each order type', async () => {
    const who = { customer_phone: '0300-0000000', customer_address: 'House 1, Test Street' };
    await expect(order({ order_type: 'Delivery' })).rejects.toThrow('Enter the customer phone number');
    await expect(order({ order_type: 'Delivery', customer_phone: '0300-0000000' })).rejects.toThrow('Enter the delivery address');
    expect((await board((await order({ order_type: 'Delivery', ...who })).id))[0]).toMatchObject({ order_type: 'Delivery', ...who, table_id: null });
    expect((await board((await order(who)).id))[0]).toMatchObject({ order_type: 'Takeaway', customer_phone: who.customer_phone, customer_address: '' });
    expect((await board((await order({ order_type: 'Dine-in', table_id: 4, ...who })).id))[0]).toMatchObject({ customer_phone: '', customer_address: '', table_id: 4 });
  });

  it('new → preparing → ready → served, one step at a time, and the order follows', async () => {
    const o = await order();
    const id = (await board(o.id))[0]!.id;
    await expect(move(id, 'ready')).rejects.toThrow('already changed');
    await expect(move(id, 'finished')).rejects.toThrow('Unknown');
    await move(id, 'preparing');
    await expect(move(id, 'preparing')).rejects.toThrow('already changed'); // second tap
    expect(await orderRow(o.id)).toMatchObject({ status: 'preparing', kitchen_started_at: expect.anything() });
    await move(id, 'ready');
    expect((await orderRow(o.id)).status).toBe('ready');
    expect((await board(o.id, ali))[0]).toMatchObject({ status: 'ready', ready_at: expect.anything() });
    await rpc(ali, 'set_order_status', { p_order_id: o.id, p_status: 'served' });
    expect(await board(o.id)).toEqual([]);
    expect((await all('select status, served_at from kitchen_tickets where id = $1', [id]))[0]).toMatchObject({ status: 'served', served_at: expect.anything() });
    expect((await orderRow(o.id)).status).toBe('ready'); // still has to be paid
  });

  it('a paid order stays in the kitchen, and a later refund knows it was started', async () => {
    const o = await order();
    await pay(o.id, 1650);
    const id = (await board(o.id))[0]!.id;
    await move(id, 'preparing');
    expect(await orderRow(o.id)).toMatchObject({ status: 'completed', kitchen_started_at: expect.anything(), deleted_at: expect.anything() });
    await move(id, 'ready');
    await move(id, 'served');
    expect((await orderRow(o.id)).status).toBe('completed');
  });
});

describe('CANCEL tickets', () => {
  it('one cancelled item: marked on the screen, a CANCEL ticket on paper, all in the audit log', async () => {
    const o = await order();
    await cancel(o.id, [{ order_item_id: await itemId(o.id, 'Test Fries'), qty: 2 }]);
    const [t] = await board(o.id);
    expect(t).toMatchObject({ status: 'new', items: [{ name: 'Test Pizza', cancelled: 0 }, { name: 'Test Fries', qty: 3, cancelled: 2 }] });
    const [, c] = await prints(o.id);
    expect(c).toMatchObject({ kind: 'cancel', duplicate: false, reason: 'customer changed', created_by_name: 'ALI', lines: [{ name: 'Test Fries', qty: 2 }] });
    expect(JSON.stringify(c)).not.toMatch(/price|amount|250/);
    const log = await all("select action, user_id, new_data from audit_log where (action = 'cancel_ticket' and record_id = $1) or (action = 'item_cancelled' and new_data ->> 'order_id' = $2) order by id", [String(c!.id), o.id]);
    expect(log.map(l => [l.action, l.user_id]).sort()).toEqual([['cancel_ticket', ali.id], ['item_cancelled', ali.id]]);
  });

  it('the whole order: one CANCEL ticket, the screen keeps it until the kitchen has seen it', async () => {
    const o = await order();
    await cancel(o.id, null);
    const [t] = await board(o.id);
    expect(t).toMatchObject({ status: 'cancelled', items: [{ cancelled: 1 }, { cancelled: 3 }] });
    expect((await prints(o.id)).map(p => [p.kind, p.lines.length])).toEqual([['kot', 2], ['cancel', 2]]);
    await expect(move(t!.id, 'preparing')).rejects.toThrow('already changed');
    await move(t!.id, 'cleared');
    expect(await board(o.id)).toEqual([]);
  });

  it('served food gets no CANCEL ticket', async () => {
    const o = await order();
    for (const s of ['preparing', 'ready', 'served']) await rpc(kitchen, 'set_order_status', { p_order_id: o.id, p_status: s });
    await cancel(o.id, null);
    expect((await prints(o.id)).map(p => p.kind)).toEqual(['kot']);
  });
});

describe('the print queue', () => {
  const claim = (device: string, after: number, skip: number[] = []) => rpc(kitchen, 'claim_kitchen_prints', { p_device: device, p_after: after, p_skip: skip });
  const last = async () => Number((await all('select coalesce(max(id), 0) as n from kitchen_prints'))[0]!.n);

  it('gives each ticket to one printer, once', async () => {
    const from = await last();
    await order();
    const a = await claim('PC 1', from);
    expect(a).toMatchObject([{ kind: 'kot', duplicate: false, order_type: 'Takeaway', lines: [{ name: 'Test Pizza' }, { name: 'Test Fries' }] }]);
    expect(await claim('PC 2', from)).toEqual([]);
    await rpc(kitchen, 'finish_kitchen_print', { p_id: a[0].id, p_device: 'PC 1' });
    await db.exec("update kitchen_prints set claimed_at = now() - interval '5 minutes'");
    expect(await claim('PC 2', from)).toEqual([]);
  });

  it('a failed ticket is tried again; one that may have come out says DUPLICATE', async () => {
    const from = await last();
    await order();
    const [a] = await claim('PC 1', from);
    await rpc(kitchen, 'finish_kitchen_print', { p_id: a.id, p_error: 'out of paper', p_device: 'PC 1' });
    expect((await all('select error, printed_at from kitchen_prints where id = $1', [a.id]))[0]).toEqual({ error: 'out of paper', printed_at: null });
    const wait = () => db.query("update kitchen_prints set claimed_at = now() - interval '2 minutes' where id = $1", [a.id]);
    await wait();
    expect(await claim('PC 1', from)).toMatchObject([{ id: a.id, duplicate: false }]);
    await wait(); // PC 1 never answered
    expect(await claim('PC 1', from)).toMatchObject([{ id: a.id, duplicate: true }]);
  });

  it('a reprint says DUPLICATE, shows only what is left and is in the audit log', async () => {
    const o = await order();
    await cancel(o.id, [{ order_item_id: await itemId(o.id, 'Test Pizza'), qty: 1 }]);
    const from = await last();
    const [t] = await board(o.id);
    const r = await rpc(kitchen, 'reprint_kitchen_ticket', { p_ticket_id: t!.id });
    expect(r).toMatchObject({ kind: 'kot', duplicate: true, lines: [{ name: 'Test Fries', qty: 3 }] });
    expect(await claim('PC 1', from)).toMatchObject([{ id: r.id, duplicate: true }]);
    const c = (await prints(o.id)).find(p => p.kind === 'cancel')!;
    const here = await rpc(ali, 'reprint_kitchen_ticket', { p_ticket_id: t!.id, p_cancel_id: c.id, p_here: true, p_device: 'Counter' });
    expect(here).toMatchObject({ kind: 'cancel', duplicate: true, lines: [{ name: 'Test Pizza', qty: 1 }] });
    expect(await claim('PC 1', from)).toEqual([]); // the counter prints that one itself
    expect((await all("select user_id from audit_log where action = 'kitchen_reprint' and record_id = any ($1) order by id", [[String(r.id), String(here.id)]])).map(l => l.user_id))
      .toEqual([kitchen.id, ali.id]);
  });
});

describe('stations', () => {
  let oven = 0, fryer = 0;
  it('the manager routes categories; a cashier or the kitchen cannot', async () => {
    const save = (u: TestUser, name: string, cats: number[], id: number | null = null, active = true) =>
      rpc(u, 'save_kitchen_station', { p_id: id, p_name: name, p_active: active, p_categories: cats });
    for (const u of [ali, kitchen]) await expect(save(u, 'Oven', [])).rejects.toThrow(/Not allowed/);
    oven = Number(await save(manager, 'Oven', [9901, 9902]));
    fryer = Number(await save(owner, 'Fryer', [9902])); // moves away from the oven
    expect(await all('select category_id::int c, station_id::int s from kitchen_station_categories order by 1')).toEqual([{ c: 9901, s: oven }, { c: 9902, s: fryer }]);
    await expect(save(manager, ' oven ', [])).rejects.toThrow('already a station');
  });

  it('each station gets its own ticket; the order is ready when all are', async () => {
    const o = await order({ lines: [pizza, fries, cola] });
    const tickets = await board(o.id);
    expect(tickets.map(t => [t.station_name, t.items.map((i: Row) => i.name)])).toEqual([['Oven', ['Test Pizza']], ['Fryer', ['Test Fries']], ['', ['Test Cola']]]);
    expect(new Set(tickets.map(t => t.day_no)).size).toBe(1);
    expect((await prints(o.id)).map(p => p.station_name).sort()).toEqual(['', 'Fryer', 'Oven']);
    const [a, b, c] = tickets;
    await move(a!.id, 'preparing');
    await move(a!.id, 'ready');
    expect((await orderRow(o.id)).status).toBe('preparing');
    await move(b!.id, 'preparing');
    await move(b!.id, 'ready');
    // The drinks are cancelled: nothing is left to wait for.
    await cancel(o.id, [{ order_item_id: await itemId(o.id, 'Test Cola'), qty: 2 }]);
    expect((await orderRow(o.id)).status).toBe('ready');
    expect((await prints(o.id)).filter(p => p.kind === 'cancel').map(p => p.station_name)).toEqual(['']);
    expect((await all('select status from kitchen_tickets where id = $1', [c!.id]))[0]!.status).toBe('cancelled');
  });

  it('a deal is split: every station sees its own parts', async () => {
    const o = await order({ lines: [deal] });
    expect((await board(o.id)).map(t => [t.station_name, t.items[0].name, t.items[0].details])).toEqual([
      ['Oven', 'Deal: Family', 'Any pizza'], ['Fryer', 'Deal: Family', '2× Test Fries']]);
    await cancel(o.id, null);
    expect((await prints(o.id)).filter(p => p.kind === 'cancel').map(p => p.lines[0].details).sort()).toEqual(['2× Test Fries', 'Any pizza']);
  });

  it('a printer can leave out a station; a station that is switched off gets no new tickets', async () => {
    const from = Number((await all('select max(id) as n from kitchen_prints'))[0]!.n);
    await order({ lines: [pizza, fries, cola] });
    const got = await rpc(kitchen, 'claim_kitchen_prints', { p_device: 'PC 1', p_after: from, p_skip: [fryer, 0] });
    expect(got.map((p: Row) => p.station_name)).toEqual(['Oven']);
    await rpc(manager, 'save_kitchen_station', { p_id: fryer, p_name: 'Fryer', p_active: false, p_categories: [9902] });
    expect((await board((await order()).id)).map(t => t.station_name)).toEqual(['Oven', '']);
  });
});

describe('what the kitchen account can see', () => {
  it('no table or view of the database gives it a price, a total or a sale', async () => {
    await pay((await order()).id, 1650);
    const tables = await all(`select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'v') and has_table_privilege('authenticated', c.oid, 'select') order by 1`);
    const money = /price|total|amount|cash|salary|cost|discount(?!_approval)|subtotal|paid/;
    const seen: string[] = [];
    for (const { t } of tables) {
      // Limits such as "alert above Rs. 500" are settings, not prices or sales.
      if (t === 'business_settings' || t === 'role_permissions') continue;
      const rows = await as<{ j: Row }>(db, kitchen, `select to_jsonb(x) as j from public."${t}" x limit 20`);
      if (rows.some(r => Object.keys(r.j).some(k => money.test(k) && k !== 'price_tbd') || /"price"|"total"/.test(JSON.stringify(r.j)))) seen.push(t as string);
    }
    expect(seen).toEqual([]);
    for (const t of ['orders', 'order_items', 'bills', 'menu_items', 'deals', 'sales_ledger']) expect(await as(db, kitchen, `select * from ${t}`), t).toEqual([]);
    expect((await as(db, ali, 'select id from orders')).length).toBeGreaterThan(0);
  });

  it('it cannot write the kitchen tables, and a visitor sees nothing at all', async () => {
    for (const u of [kitchen, owner]) {
      await expect(as(db, u, "update kitchen_tickets set status = 'served'")).rejects.toThrow(/permission denied/);
      await expect(as(db, u, 'delete from kitchen_prints')).rejects.toThrow(/permission denied/);
    }
    for (const t of ['kitchen_tickets', 'kitchen_prints', 'kitchen_board', 'kitchen_print_list', 'kitchen_stations']) {
      await expect(as(db, null, `select * from ${t}`), t).rejects.toThrow(/permission denied/);
    }
    await expect(rpc(null, 'claim_kitchen_prints', { p_device: 'x' })).rejects.toThrow(/permission denied/);
  });

  it('losses are closed for the kitchen until the owner allows them', async () => {
    await expect(rpc(kitchen, 'list_loss_items')).rejects.toThrow(/Not allowed/);
    await rpc(owner, 'set_role_permission', { p_role: 'kitchen', p_permission: 'losses', p_allowed: true });
    expect(await rpc(kitchen, 'list_loss_items')).toEqual([]);
  });

  it('screens are told of changes to tickets and prints, never of money', async () => {
    const pub = (await all("select tablename t from pg_publication_tables where pubname = 'supabase_realtime'")).map(r => r.t);
    expect(pub).toEqual(expect.arrayContaining(['kitchen_tickets', 'kitchen_prints']));
    // Realtime sends a row only to those who may read it; these are for the owner's dashboard (0022).
    for (const t of ['bills', 'payments', 'bill_adjustments', 'cash_sessions', 'cash_movements', 'expense_ledger', 'owner_alerts', 'goods_receipts', 'supplier_payments', 'stock_losses']) {
      expect(pub).toContain(t);
      expect(await as(db, kitchen, `select * from ${t}`).catch(() => []), t).toEqual([]);
    }
    expect((await all('select count(*)::int n from bills'))[0]!.n).toBeGreaterThan(0);
  });
});
