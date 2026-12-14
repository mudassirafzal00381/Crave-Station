// @vitest-environment node
// Phase 11: whoever has switched on the second step has no rights without it,
// sessions end at once, recovery codes, sign-in alerts, backups and exports.
import type { PGlite } from '@electric-sql/pglite';
import { addFactor, addSession, addUser, as, createDb, openShift, type TestUser } from './harness';

let db: PGlite, owner: TestUser, sara: TestUser, ali: TestUser;
const call = async <T = Record<string, unknown>>(u: TestUser | null, sql: string, params: unknown[] = []) => (await as<{ r: T }>(db, u, `select ${sql} as r`, params))[0]!.r;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const state = async (u: TestUser) => (await call<{ state: string }>(u, "public.my_session('Test device')")).state;

beforeEach(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  sara = await addUser(db, 'sara', 'manager', '7391');
  ali = await addUser(db, 'ali', 'cashier', '4826');
  await openShift(db, ali, 500);
}, 60_000);
afterEach(() => db.close());

describe('an owner with the second step switched on', () => {
  // Every way in: password only; a token that claims aal2 for a session that is
  // not; a finished session with an old token; a session that does not exist.
  const ways: [string, (o: TestUser) => Promise<TestUser>, string][] = [
    ['password only', o => addSession(db, o, 'aal1'), 'code_needed'],
    ['a token that says aal2, but the session is not', async o => ({ ...(await addSession(db, o, 'aal1')), aal: 'aal2' }), 'code_needed'],
    ['an old token from before the code', async o => ({ ...(await addSession(db, o, 'aal2')), aal: 'aal1' }), 'code_needed'],
    ['a token without aal', async o => ({ ...(await addSession(db, o, 'aal2')), aal: undefined }), 'code_needed'],
    ['a session that does not exist', async o => ({ ...o, session: crypto.randomUUID() }), 'ended'],
    ['no session in the token', async o => ({ ...o, session: undefined }), 'ended'],
    ['the session of somebody else', async o => ({ ...o, session: sara.session }), 'ended'],
  ];
  it.each(ways)('%s: no table, no function', async (_name, make, expected) => {
    const thief = await make(owner);
    expect(await state(thief)).toBe(expected);
    await db.query(`insert into public.login_attempts (username, success) values ('x', true)`);
    await db.query(`insert into public.backup_log (ok, file_name) values (true, 'x')`);

    const tables = await rows<{ t: string }>(`select c.relname as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
      and has_table_privilege('authenticated', c.oid, 'select') order by 1`);
    expect(tables.length).toBeGreaterThan(50);
    let filled = 0;
    for (const { t } of tables) {
      const seen = (await as(db, thief, `select 1 from public."${t}" limit 1`)).length;
      if ((await as(db, owner, `select 1 from public."${t}" limit 1`)).length) filled++;
      expect(`${t}: ${seen}`).toBe(`${t}: 0`);
    }
    expect(filled).toBeGreaterThan(15); // the same question with a full sign-in does find rows
  }, 60_000);

  it('only the own name can be read, and nothing written', async () => {
    const thief = await addSession(db, owner, 'aal1');
    expect(await as(db, thief, 'select username from public.profiles')).toEqual([{ username: 'boss' }]);
    expect(await as(db, owner, 'select username from public.profiles')).toHaveLength(3);
    await expect(as(db, thief, `insert into public.settings (key, value, updated_at) values ('security', '{}', null)`)).rejects.toThrow(/row-level security/);
    expect(await as(db, thief, `update public.business_settings set name = 'Hacked' returning 1`)).toHaveLength(0);
  });

  it('every function the app may call refuses, or tells only about the own sign-in', async () => {
    const thief = await addSession(db, owner, 'aal1');
    const fns = await rows<{ name: string; sig: string; n: number; types: string[] }>(`select p.proname as name, p.oid::regprocedure::text as sig, p.pronargs as n,
        array(select format_type(t, null) from unnest(p.proargtypes) t) as types
      from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute') and p.prorettype <> 'trigger'::regtype order by 1`);
    expect(fns.length).toBeGreaterThan(50);
    const open: string[] = [];
    for (const f of fns) {
      const args = f.types.map(t => (t === 'uuid' ? 'gen_random_uuid()' : t === 'date' ? `'2026-12-13'::date` : t === 'jsonb' ? `'{}'::jsonb` : t === 'boolean' ? 'true' : t.endsWith('[]') ? `'{}'::${t}` : `'1'::${t}`));
      const answer = await as<{ r: unknown }>(db, thief, `select * from public."${f.name}"(${args.join(', ')}) r`).then(r => JSON.stringify(r), (e: Error) => `refused: ${e.message}`);
      if (!/authenticator app is needed|Not allowed for your role/.test(answer)) open.push(`${f.name} → ${answer.slice(0, 160)}`);
    }
    // What is left answers without saying anything about the business.
    expect(open.map(o => o.split(' → ')[0])).toEqual(expect.arrayContaining(['my_session', 'use_recovery_code', 'wrong_code']));
    expect(open).toMatchInlineSnapshot(`
      [
        "my_session → [{"r":{"role":"owner","state":"code_needed","codes_left":null,"two_factor":true}}]",
        "remove_push_subscription → [{"r":null}]",
        "sync_table_versions → [{"table_name":"menu_categories","max_updated_at":null,"row_count":0},{"table_name":"menu_items","max_updated_at":null,"row_count":0},{"table_name":"deals","max",
        "use_recovery_code → [{"r":{"result":"wrong"}}]",
        "wrong_code → [{"r":null}]",
      ]
    `);
  }, 60_000);

  it('without an authenticator the password is enough (0031); an unfinished setup changes nothing', async () => {
    await db.query('delete from auth.mfa_factors');
    const plain = await addSession(db, owner, 'aal1');
    expect(await state(plain)).toBe('ok');
    expect(await call(plain, 'public.owner_dashboard()')).toHaveProperty('sales');
    await addFactor(db, owner.id, 'unverified');
    expect(await state(plain)).toBe('ok');
    await db.query(`update auth.mfa_factors set status = 'verified'`);
    expect(await state(plain)).toBe('code_needed');
    await expect(call(plain, 'public.owner_dashboard()')).rejects.toThrow('authenticator app is needed');
    expect(await state(owner)).toBe('ok');
    expect(await call(owner, 'public.owner_dashboard()')).toHaveProperty('sales');
  });
});

describe('managers and staff', () => {
  it('optional for managers, and then needed', async () => {
    expect(await state(sara)).toBe('ok');
    await addFactor(db, sara.id);
    expect(await state(sara)).toBe('code_needed');
    await expect(call(sara, 'public.owner_dashboard()')).rejects.toThrow('authenticator app is needed');
    const full = await addSession(db, sara, 'aal2');
    expect(await state(full)).toBe('ok');
    await call(full, 'public.turn_off_two_factor()');
    expect(await state(sara)).toBe('ok');
    await expect(call(full, 'public.turn_off_two_factor($1)', [owner.id])).rejects.toThrow('Not allowed');
    const half = await addSession(db, owner, 'aal1');
    await expect(call(half, 'public.turn_off_two_factor()')).rejects.toThrow('authenticator app is needed');
    await call(owner, 'public.turn_off_two_factor()');
    expect(await state(half)).toBe('ok');
    await expect(call(ali, 'public.turn_off_two_factor()')).rejects.toThrow('Not allowed');
  });

  it('the owner switches it off for a manager who lost everything', async () => {
    await addFactor(db, sara.id);
    await call(owner, 'public.turn_off_two_factor($1)', [sara.id]);
    expect(await state(sara)).toBe('ok');
    expect(await rows(`select user_id, record_id from public.audit_log where action = 'two_factor_off'`)).toEqual([{ user_id: owner.id, record_id: sara.id }]);
  });

  it('a manager with a second step still approves on the screen of somebody else with the PIN', async () => {
    await addFactor(db, sara.id);
    expect(await call(ali, `public.approve_action($1, '7391', 'discount', 100)`, [sara.id]).catch(e => (e as Error).message)).not.toMatch(/authenticator/);
  });
});

describe('signed-in devices', () => {
  it('signing out from another device works at once', async () => {
    const phone = await addSession(db, owner, 'aal2');
    await call(phone, "public.my_session('Phone')");
    await call(ali, "public.my_session('Till 1')");
    const list = await call<{ sessions: { id: string; device: string; current: boolean; name: string; ip: string }[]; people: { name: string; two_factor: boolean }[] }>(owner, 'public.list_sessions()');
    expect(list.sessions[0]).toMatchObject({ id: owner.session, current: true });
    expect(list.sessions.find(s => s.id === phone.session)).toMatchObject({ device: 'Phone', ip: '10.0.0.7', current: false });
    expect(list.sessions.map(s => s.name)).toContain('ALI');
    expect(list.people).toEqual([expect.objectContaining({ name: 'BOSS', two_factor: true }), expect.objectContaining({ name: 'SARA', two_factor: false })]);

    expect(await as(db, ali, 'select 1 from public.menu_items limit 1')).toHaveLength(1);
    expect(await call(owner, 'public.end_session($1)', [ali.session])).toBe(1);
    expect(await state(ali)).toBe('ended');
    expect(await as(db, ali, 'select 1 from public.menu_items limit 1')).toHaveLength(0);
    await expect(call(ali, 'public.list_sessions()')).rejects.toThrow('You were signed out');
    expect(await call(owner, 'public.end_session($1)', [ali.session])).toBe(0);

    expect(await call(owner, 'public.end_session()')).toBe(1);
    expect(await state(phone)).toBe('ended');
    expect(await state(owner)).toBe('ok');
    await expect(call(owner, 'public.end_session($1)', [owner.session])).rejects.toThrow('in your hand');
    expect((await rows(`select 1 from public.audit_log where action = 'signed_out_remotely'`))).toHaveLength(2);
  });

  it('others see and end only their own', async () => {
    const list = await call<{ sessions: { user_id: string }[]; people: unknown; failed: unknown }>(sara, 'public.list_sessions()');
    expect(list.sessions.map(s => s.user_id)).toEqual([sara.id]);
    expect(list.people).toBeNull();
    expect(list.failed).toBeNull();
    await expect(call(sara, 'public.end_session($1)', [owner.session])).rejects.toThrow('Not allowed');
  });

  it('an ended session by date does not count', async () => {
    await db.query(`update auth.sessions set not_after = now() - interval '1 minute' where id = $1`, [ali.session]);
    expect(await state(ali)).toBe('ended');
  });
});

describe('recovery codes', () => {
  it('ten codes; one replaces the lost phone, once', async () => {
    const codes = await call<string[]>(owner, 'public.new_recovery_codes()');
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    codes.forEach(c => expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/));
    expect(JSON.stringify(await rows('select * from private.recovery_codes'))).not.toContain(codes[0]!.replace('-', ''));
    expect(await call(owner, "public.my_session('x')")).toMatchObject({ codes_left: 10, two_factor: true });

    const thief = await addSession(db, owner, 'aal1');
    await expect(call(thief, 'public.new_recovery_codes()')).rejects.toThrow('authenticator app is needed');
    await expect(call(owner, 'public.use_recovery_code($1)', [codes[0]])).rejects.toThrow('not needed');

    const other = await addSession(db, owner, 'aal1');
    expect(await call(other, 'public.use_recovery_code($1)', [codes[0]!.toLowerCase().replace('-', ' ')])).toEqual({ result: 'ok', left: 9 });
    // In without the lost phone (0031). Every other device is out.
    expect(await state(other)).toBe('ok');
    expect([await state(owner), await state(thief)]).toEqual(['ended', 'ended']);
    expect(await rows(`select kind, login_name from public.owner_alerts`)).toEqual([{ kind: 'recovery_code', login_name: 'boss' }]);

    await addFactor(db, owner.id);
    const again = await addSession(db, owner, 'aal1');
    expect(await call(again, 'public.use_recovery_code($1)', [codes[0]])).toEqual({ result: 'wrong' });
    const full = await addSession(db, owner, 'aal2');
    const fresh = await call<string[]>(full, 'public.new_recovery_codes()');
    expect(await call(again, 'public.use_recovery_code($1)', [codes[1]])).toEqual({ result: 'wrong' });
    expect(await call(again, 'public.use_recovery_code($1)', [fresh[1]])).toEqual({ result: 'ok', left: 9 });
  });

  it('five wrong codes block it, also for the right one, and the owner is told', async () => {
    const codes = await call<string[]>(owner, 'public.new_recovery_codes()');
    const thief = await addSession(db, owner, 'aal1');
    for (let i = 0; i < 5; i++) expect(await call(thief, 'public.use_recovery_code($1)', [`AAAAA-0000${i}`])).toEqual({ result: 'wrong' });
    expect(await call(thief, 'public.use_recovery_code($1)', [codes[0]])).toMatchObject({ result: 'locked' });
    expect(await rows(`select kind, message from public.owner_alerts`)).toEqual([{ kind: 'failed_login', message: '5 wrong PINs, passwords or codes for "boss" from internet address 10.0.0.7.' }]);
    await db.query(`update private.login_throttle set locked_until = now() - interval '1 second' where username like 'recovery|%'`);
    expect(await call(thief, 'public.use_recovery_code($1)', [codes[0]])).toMatchObject({ result: 'ok' });
  });

  it('a code belongs to one person', async () => {
    const codes = await call<string[]>(owner, 'public.new_recovery_codes()');
    await addFactor(db, sara.id);
    expect(await call(sara, 'public.use_recovery_code($1)', [codes[0]])).toEqual({ result: 'wrong' });
  });
});

describe('wrong sign-ins', () => {
  const start = async (email: string, ip: string) => (await rows<{ r: unknown }>('select public.password_login_start($1, $2) as r', [email, ip]))[0]!.r;
  const done = (email: string, ok: boolean, ip: string) => db.query('select public.password_login_done($1, $2, $3)', [email, ok, ip]);
  const mail = 'boss@test.invalid';

  it('five wrong passwords from one address lock that address, not the owner elsewhere', async () => {
    for (let i = 0; i < 5; i++) { expect(await start(mail, '1.1.1.1')).toBeNull(); await done(mail, false, '1.1.1.1'); }
    expect(await start(mail.toUpperCase(), '1.1.1.1')).toBeInstanceOf(Date);
    expect(await start(mail, '2.2.2.2')).toBeNull();
    await done(mail, true, '2.2.2.2');
    expect(await rows(`select kind, login_name from public.owner_alerts`)).toEqual([{ kind: 'failed_login', login_name: 'boss' }]);
    expect((await call<{ failed: unknown[] }>(owner, 'public.list_sessions()')).failed).toHaveLength(6);
    for (let i = 0; i < 3; i++) { await start(mail, '3.3.3.3'); await done(mail, false, '3.3.3.3'); }
    expect(await rows(`select 1 from public.owner_alerts`)).toHaveLength(1); // once an hour per name
  });

  it('the right password starts the count again', async () => {
    for (let i = 0; i < 4; i++) { await start(mail, '1.1.1.1'); await done(mail, false, '1.1.1.1'); }
    await start(mail, '1.1.1.1'); await done(mail, true, '1.1.1.1');
    expect(await start(mail, '1.1.1.1')).toBeNull();
  });

  it('wrong PINs and unknown names are told too', async () => {
    for (let i = 0; i < 6; i++) await db.query(`select * from public.staff_pin_check('ali', '0000', '9.9.9.9')`);
    for (let i = 0; i < 5; i++) await db.query(`select * from public.staff_pin_check('nobody', '0000', '9.9.9.9')`);
    const m = await rows<{ message: string }>(`select message from public.owner_alerts order by id`);
    expect(m).toEqual([{ message: '5 wrong PINs, passwords or codes for "ali" from internet address 9.9.9.9.' }, { message: '5 wrong PINs, passwords or codes for "nobody" (no such user) from internet address 9.9.9.9.' }]);
  });

  it('the app and the public cannot call what belongs to the server', async () => {
    for (const f of [`public.password_login_start('a', '')`, `public.password_login_done('a', true, '')`, `public.session_state_of(gen_random_uuid(), gen_random_uuid(), 'aal2')`]) {
      await expect(call(owner, f)).rejects.toThrow('permission denied');
      await expect(call(null, f)).rejects.toThrow('permission denied');
    }
    const [a, b] = [await rows('select public.session_state_of($1, $2, $3) as s', [owner.id, owner.session, 'aal2']), await rows('select public.session_state_of($1, $2, $3) as s', [owner.id, owner.session, 'aal1'])];
    expect([a, b]).toEqual([[{ s: 'ok' }], [{ s: 'code_needed' }]]);
  });
});

describe('backups', () => {
  const log = (hours: number, ok = true) => db.query(`insert into public.backup_log (finished_at, ok, file_name, size_bytes, note) values (now() - make_interval(hours => $1), $2, 'f', 5, $3)`, [hours, ok, ok ? '' : 'no space']);
  const status = () => call<{ late: boolean; failed: unknown; last_ok: string | null }>(owner, 'public.backup_status()');

  it('late after 26 hours, or when there is none; a failed one does not count', async () => {
    expect(await status()).toMatchObject({ late: true, last_ok: null, failed: null });
    await log(27);
    expect(await status()).toMatchObject({ late: true });
    await log(25);
    expect(await status()).toMatchObject({ late: false });
    await log(1, false);
    expect(await status()).toMatchObject({ late: false, failed: { note: 'no space' } });
    expect(await rows(`select kind, message from public.owner_alerts`)).toEqual([{ kind: 'backup_failed', message: 'The backup did not work: no space' }]);
    await expect(call(sara, 'public.backup_status()')).rejects.toThrow('Not allowed');
    await expect(as(db, owner, `insert into public.backup_log (ok) values (true)`)).rejects.toThrow('permission denied');
    await expect(db.query('delete from public.backup_log')).rejects.toThrow();
  });
});

describe('a table added later', () => {
  it('has the second lock', async () => {
    expect(await rows(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'profiles'
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'full_sign_in' and p.permissive = 'RESTRICTIVE')`)).toEqual([]);
    expect(await rows(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)).toEqual([]);
  });
});
