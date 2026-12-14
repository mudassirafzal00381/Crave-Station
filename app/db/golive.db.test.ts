// @vitest-environment node
// Rehearsal of the go-live: the live project stood at 0012 with one open order
// without a price and one sale. The new menu (0028, 0029) goes live first. Every later migration runs on such data, and the
// check files for the live project pass on the way. GOLIVE_OUT=<file> keeps the
// fingerprint after each migration (tests/sql/fingerprint.sql).
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { addUser, as, createDb, migrationFiles, migrationSql, openShift } from './harness';
const fingerprint = readFileSync('../tests/sql/fingerprint.sql', 'utf8');
it('the live data of before the go-live survives every migration, and each check passes', async () => {
  const db = await createDb(12);
  const prints: Record<string, unknown> = {};
  const print = async (n: string) => { prints[n] = (await db.query<{ r: unknown }>(fingerprint)).rows[0]!.r; };
  await print('0012');
  await db.exec(`alter table auth.users add column instance_id uuid, add column aud text, add column role text, add column if not exists encrypted_password text,
  add column email_confirmed_at timestamptz, add column created_at timestamptz, add column updated_at timestamptz, add column raw_app_meta_data jsonb, add column raw_user_meta_data jsonb`);
  await addUser(db, 'owner1', 'owner', null); await addUser(db, 'manager1', 'manager', '4821'); const cashier = await addUser(db, 'cashier1', 'cashier', '4822');
  // Three more orders were taken on the old screens on the day of the go-live, with the new menu.
  const late = [['ORD1797234850130', null, false, 950, [{ qty: 1, desc: '', name: 'Chicken Tikka Pizza (Medium)', size: 'Medium', price: 950, itemId: 1065 }]],
    ['ORD1797234904407', 1, false, 1050, [{ qty: 1, desc: '', name: 'Chicken Fajita Pizza (Medium)', size: 'Medium', price: 1050, itemId: 1066, modifiers: [{ name: 'Extra Cheese', group: 'Extra Toppings', price: 100 }] }]],
    ['ORD1797234947134', 1, true, 1030, [{ qty: 1, desc: '', name: 'Zinger Cheese Burger', price: 380, itemId: 1029 }, { qty: 1, desc: '', name: 'Loaded Fries (Small)', size: 'Small', price: 450, itemId: 1102 }, { qty: 1, desc: '', name: 'Drink (1.5 Liter)', price: 200, itemId: 615 }]]] as const;
  const pizza = `[{"qty":1,"desc":"","name":"Special Pizza (Small 6\\")","size":"Small 6\\"","price":0,"itemId":111}]`, burger = `[{"qty":1,"desc":"","name":"Special Burger","price":400,"itemId":211}]`;
  await db.query(`insert into orders (id,note,time,items,total,status,waiter,table_id,is_add_on,created_at,order_type,updated_at,deleted_at) values
    ('ORD1797078999706','','05:36 pm',$1::jsonb,0,'preparing','W',null,false,'2026-12-12T12:36:40Z','Takeaway',null,null),
    ('ORD1797079064472','','05:37 pm',$2::jsonb,400,'completed','W',1,false,'2026-12-12T12:37:45Z','Dine-in',null,'2026-12-12T12:38:37Z')`, [pizza, burger]);
  await db.query(`insert into sales_ledger (id,tax,date,items,total,closed,waiter,payment,discount,per_head,table_id,created_at,invoice_no,order_type,closeout_id,service_charge,delivery_charge,updated_at)
    values ('SL1797079084179360',0,'2026-12-12',$1::jsonb,450,0,'W','Cash',50,0,1,'2026-12-12T12:38:37Z','SL1797079084179360','Dine-in','',0,100,null)`, [burger]);
  await db.query(`insert into unpaid_bills (time,items,bill_key,order_id,deleted_at,updated_at) values ('05:36 pm',$1::jsonb,'ORD1797078999706','ORD1797078999706',null,null)`, [pizza]);
  for (const f of [...migrationFiles().filter(x => x >= '0028' && x < '003'), ...migrationFiles().filter(x => x > '0013' && x < '0028'), ...migrationFiles().filter(x => x >= '003')]) {
    await db.exec(`begin; ${migrationSql(f)}; commit;`);
    await print(f.slice(0, 4));
    const n = Number(f.slice(0, 4));
    if (n === 29) {
      for (const [id, table, addOn, total, items] of late) await db.query(`insert into orders (id,note,time,items,total,status,waiter,table_id,is_add_on,order_type,updated_at,deleted_at)
        values ($1,'','12:54 pm',$2::jsonb,$3,'pending','W',$4,$5,$6,null,null)`, [id, JSON.stringify(items), total, table, addOn, table ? 'Dine-in' : 'Takeaway']);
    }
    const checks: Record<number, string[]> = { 13: ['phase5'], 15: ['phase5', 'phase6a'], 17: ['phase5', 'phase6a', 'phase6b'], 19: ['phase5', 'phase6a', 'phase6b', 'phase7'], 21: ['phase8'], 23: ['phase9'], 25: ['phase10'], 27: ['phase5', 'phase6a', 'phase6b', 'phase7', 'phase8', 'phase9', 'phase10', 'phase11'] };
    for (const c of checks[n] ?? []) {
      const file = readdirSync('../tests/sql').find(x => x.startsWith(c + '-') && x.endsWith('check.sql'))!;
      const message = await db.exec(readFileSync('../tests/sql/' + file, 'utf8')).then(() => 'no exception', (e: Error) => e.message);
      expect(`${f} ${file}: ${message}`).toMatch(/RESULT: PASS/);
      await db.exec('rollback').catch(() => undefined);
    }
  }
  if (process.env.GOLIVE_OUT) writeFileSync(process.env.GOLIVE_OUT, JSON.stringify(prints, null, 1));
  expect((await db.query(`select invoice_no, total::float, discount::float, delivery_charge::float, (select sum(amount)::float from payments) as paid from bills`)).rows)
    .toEqual([{ invoice_no: 'SL1797079084179360', total: 450, discount: 50, delivery_charge: 100, paid: 450 }]);
  expect((await db.query('select id, status from orders order by id')).rows)
    .toEqual([{ id: 'ORD1797078999706', status: 'preparing' }, { id: 'ORD1797079064472', status: 'completed' }, ...late.map(o => ({ id: o[0], status: 'pending' }))]);

  // The orders of the old screens can be billed and paid on the new one.
  await openShift(db, cashier);
  const bill = async (ids: string[]) => (await as<{ r: { total: number; status: string } }>(db, cashier, 'select public.create_bill(p_key => $1, p_bill => $2::jsonb, p_payments => $3::jsonb, p_device => $4) as r',
    [crypto.randomUUID(), JSON.stringify({ order_ids: ids }), JSON.stringify([{ method: 'cash', amount: ids.length === 2 ? 2080 : 950 }]), 'Counter PC']))[0]!.r;
  expect(await bill(['ORD1797234850130'])).toMatchObject({ total: 950, status: 'paid' });
  expect(await bill(['ORD1797234904407', 'ORD1797234947134'])).toMatchObject({ total: 2080, status: 'paid' });
}, 300000);
