// crave-auth — login and user administration for Crave Station (Phases 2 and 11).
//
// Deployed with verify_jwt = false: the public actions (setup_status,
// setup_owner, pin_login, owner_login) must work before anyone is signed in;
// every other action checks the caller's access token itself (requireCaller),
// and that the session is complete (migrations 0027 and 0031).
//
// Actions (POST JSON { action, ... }):
//   setup_status                        → { needsSetup }
//   setup_owner   { owner, business }   → first-run only; creates the Owner
//   pin_login     { username, pin }     → { session } for staff (not owner)
//   owner_login   { username, password } → { session }; the e-mail works too. With
//                                         an authenticator app switched on it gives
//                                         no rights before the code
//   create_staff  { username, name, role, pin }        (owner, manager)
//   update_staff  { user_id, name?, role? }            (owner, manager)
//   set_active    { user_id, active }                  (owner, manager)
//   reset_pin     { user_id, pin }                     (owner, manager)
//   change_own_pin      { current_pin, new_pin }       (staff with a PIN)
//   change_own_password { current_password, new_password }   (owner)
//
// Secrets used (set automatically by Supabase): SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY. The service-role key never
// leaves this function.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const STAFF_EMAIL_DOMAIN = "staff.cravestation.invalid";
const STAFF_ROLES = ["manager", "cashier", "kitchen"] as const;
const PIN_RE = /^[0-9]{4,8}$/;
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const MIN_PASSWORD = 10;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function admin(): SupabaseClient {
  return createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function publicClient(): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function clientIp(req: Request): string {
  // Set by Cloudflare in front of Supabase; the other header can be made up.
  const fwd = req.headers.get("x-forwarded-for") || "";
  return (req.headers.get("cf-connecting-ip") || fwd.split(",")[0] || "").trim().slice(0, 64);
}

function str(v: unknown, max = 200): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function randomSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

async function audit(db: SupabaseClient, actorId: string | null, action: string, entityId: string,
                     details: Record<string, unknown>, ip: string) {
  const { error } = await db.rpc("write_audit", {
    p_actor_id: actorId, p_action: action, p_entity: "profiles", p_entity_id: entityId,
    p_details: details, p_ip: ip,
  });
  if (error) console.error("audit failed", action, error.message);
}

type Caller = { id: string; role: string; username: string; email: string };

function tokenClaims(token: string): { session_id?: string; aal?: string } {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    throw new HttpError(401, "Session expired, please sign in again");
  }
}

async function requireCaller(req: Request, db: SupabaseClient): Promise<Caller> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Not signed in");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, "Session expired, please sign in again");
  const { data: prof } = await db.from("profiles").select("role, active, username")
    .eq("user_id", data.user.id).maybeSingle();
  if (!prof || !prof.active) throw new HttpError(403, "Account is not active");
  // getUser has confirmed the token, so what it says about itself is true.
  const claims = tokenClaims(token);
  const { data: state, error: stateErr } = await db.rpc("session_state_of", {
    p_user: data.user.id, p_session: claims.session_id ?? null, p_aal: claims.aal ?? "",
  });
  if (stateErr) throw new HttpError(500, "Login unavailable");
  if (state === "ended") throw new HttpError(401, "You were signed out. Please sign in again.");
  if (state !== "ok") throw new HttpError(403, "The code from your authenticator app is needed");
  return { id: data.user.id, role: prof.role, username: prof.username, email: data.user.email || "" };
}

// Owner manages manager/cashier/kitchen; manager manages cashier/kitchen.
function assertCanManage(caller: Caller, targetRole: string) {
  const allowed = caller.role === "owner" ? ["manager", "cashier", "kitchen"]
    : caller.role === "manager" ? ["cashier", "kitchen"] : [];
  if (!allowed.includes(targetRole)) throw new HttpError(403, "Not allowed for your role");
}

async function loadTarget(db: SupabaseClient, userId: string) {
  const { data } = await db.from("profiles").select("user_id, username, name, role, active")
    .eq("user_id", userId).maybeSingle();
  if (!data) throw new HttpError(404, "User not found");
  return data;
}

async function hashPin(db: SupabaseClient, pin: string): Promise<string> {
  if (!PIN_RE.test(pin)) throw new HttpError(400, "PIN must be 4 to 8 digits");
  const { data, error } = await db.rpc("hash_pin", { p_pin: pin });
  if (error || !data) throw new HttpError(500, "Could not save PIN");
  return data as string;
}

// ── Public actions ─────────────────────────────────────────────────────────

async function setupStatus(db: SupabaseClient) {
  const { data, error } = await db.rpc("setup_needed");
  if (error) throw new HttpError(500, "Status unavailable");
  return { needsSetup: data === true };
}

async function setupOwner(db: SupabaseClient, body: Record<string, any>, ip: string) {
  const { needsSetup } = await setupStatus(db);
  if (!needsSetup) throw new HttpError(409, "Setup is already complete");

  const owner = body.owner || {};
  const business = body.business || {};
  const email = str(owner.email, 254).toLowerCase();
  const password = typeof owner.password === "string" ? owner.password : "";
  const name = str(owner.name, 80);
  const biz = {
    name: str(business.name, 120),
    address: str(business.address, 300),
    phone: str(business.phone, 40),
  };
  if (!name) throw new HttpError(400, "Owner name is required");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "A valid email is required");
  if (password.length < MIN_PASSWORD) throw new HttpError(400, `Password must be at least ${MIN_PASSWORD} characters`);
  if (!biz.name) throw new HttpError(400, "Business name is required");

  const { data: created, error } = await db.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { name },
  });
  if (error || !created?.user) throw new HttpError(400, error?.message || "Could not create owner");

  const { error: setupErr } = await db.rpc("complete_setup", {
    p_owner_id: created.user.id, p_owner_name: name, p_username: "owner", p_business: biz, p_ip: ip,
  });
  if (setupErr) {
    // Lost a race with another setup, or the profile failed: undo the user.
    await db.auth.admin.deleteUser(created.user.id);
    throw new HttpError(409, "Setup is already complete");
  }
  return { ok: true };
}

async function pinLogin(db: SupabaseClient, body: Record<string, any>, ip: string) {
  const username = str(body.username, 64).toLowerCase();
  const pin = typeof body.pin === "string" ? body.pin : "";
  const { data, error } = await db.rpc("staff_pin_check", { p_username: username, p_pin: pin, p_ip: ip });
  if (error) throw new HttpError(500, "Login unavailable");
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || row.status === "invalid") throw new HttpError(401, "Wrong username or PIN");
  if (row.status === "locked") {
    return json(429, { error: "Too many wrong PINs. Try again later.", lockedUntil: row.locked_until });
  }

  const { data: userData, error: userErr } = await db.auth.admin.getUserById(row.user_id);
  if (userErr || !userData?.user?.email) throw new HttpError(500, "Login unavailable");
  const { data: link, error: linkErr } = await db.auth.admin.generateLink({
    type: "magiclink", email: userData.user.email,
  });
  const tokenHash = link?.properties?.hashed_token;
  if (linkErr || !tokenHash) throw new HttpError(500, "Login unavailable");
  const { data: verified, error: otpErr } = await publicClient().auth.verifyOtp({
    type: "magiclink", token_hash: tokenHash,
  });
  if (otpErr || !verified?.session) throw new HttpError(500, "Login unavailable");
  const s = verified.session;
  return { session: { access_token: s.access_token, refresh_token: s.refresh_token } };
}

/** Checks the owner's password. Wrong ones are counted and reported to the owner (0027). */
async function passwordSession(db: SupabaseClient, email: string, password: string, ip: string, wrong: string) {
  const { data: lockedUntil, error: startErr } = await db.rpc("password_login_start", { p_email: email, p_ip: ip });
  if (startErr) throw new HttpError(500, "Login unavailable");
  if (lockedUntil) throw new HttpError(429, "Too many wrong passwords. Try again in 15 minutes.");
  const { data, error } = await publicClient().auth.signInWithPassword({ email, password });
  // Only a refused password counts as a wrong one, not a server that is down.
  if (error && error.status !== 400) throw new HttpError(error.status === 429 ? 429 : 500, error.status === 429 ? "Too many tries. Wait a few minutes." : "Login unavailable");
  const { error: doneErr } = await db.rpc("password_login_done", { p_email: email, p_ok: !error, p_ip: ip });
  if (doneErr) console.error("password_login_done", doneErr.message);
  if (error || !data.session) throw new HttpError(401, wrong);
  return data.session;
}

/** The e-mail behind an owner's username, or null. */
async function ownerEmail(db: SupabaseClient, username: string): Promise<string | null> {
  const { data, error } = await db.from("profiles").select("user_id").eq("username", username).eq("role", "owner").maybeSingle();
  if (error) throw new HttpError(500, "Login unavailable");
  if (!data) return null;
  const { data: found, error: userErr } = await db.auth.admin.getUserById(data.user_id);
  if (userErr || !found?.user?.email) throw new HttpError(500, "Login unavailable");
  return found.user.email.toLowerCase();
}

async function ownerLogin(db: SupabaseClient, body: Record<string, any>, ip: string) {
  // "email" is what the app sent before 0031.
  const login = str(body.username ?? body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password.slice(0, 500) : "";
  if (!login || !password) throw new HttpError(400, "Username and password are needed");
  // An unknown name goes the same way as a wrong password: counted, locked after
  // five, and the answer does not tell which of the two was wrong.
  const email = login.includes("@") ? login : (await ownerEmail(db, login)) ?? `${login}@${STAFF_EMAIL_DOMAIN}`;
  const s = await passwordSession(db, email, password, ip, "Wrong username or password");
  return { session: { access_token: s.access_token, refresh_token: s.refresh_token } };
}

// ── Signed-in actions ──────────────────────────────────────────────────────

async function createStaff(db: SupabaseClient, caller: Caller, body: Record<string, any>, ip: string) {
  const username = str(body.username, 32).toLowerCase();
  const name = str(body.name, 80);
  const role = str(body.role, 20);
  const pin = typeof body.pin === "string" ? body.pin : "";
  if (!USERNAME_RE.test(username)) throw new HttpError(400, "Username: 3–32 letters, digits, . _ -");
  if (!name) throw new HttpError(400, "Name is required");
  if (!(STAFF_ROLES as readonly string[]).includes(role)) throw new HttpError(400, "Unknown role");
  assertCanManage(caller, role);
  const pinHash = await hashPin(db, pin);

  const { data: taken } = await db.from("profiles").select("user_id").ilike("username", username).maybeSingle();
  if (taken) throw new HttpError(409, "Username already exists");

  const { data: created, error } = await db.auth.admin.createUser({
    email: `staff-${crypto.randomUUID()}@${STAFF_EMAIL_DOMAIN}`,
    password: randomSecret(),
    email_confirm: true,
    user_metadata: { name },
  });
  if (error || !created?.user) throw new HttpError(500, "Could not create user");
  const { error: profErr } = await db.from("profiles").insert({
    user_id: created.user.id, username, name, role, active: true, pin_hash: pinHash,
  });
  if (profErr) {
    await db.auth.admin.deleteUser(created.user.id);
    throw new HttpError(409, "Username already exists");
  }
  await audit(db, caller.id, "user_created", created.user.id, { username, name, role }, ip);
  return { user_id: created.user.id };
}

async function updateStaff(db: SupabaseClient, caller: Caller, body: Record<string, any>, ip: string) {
  const target = await loadTarget(db, str(body.user_id, 64));
  assertCanManage(caller, target.role);
  const changes: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = str(body.name, 80);
    if (!name) throw new HttpError(400, "Name is required");
    changes.name = name;
  }
  if (body.role !== undefined) {
    const role = str(body.role, 20);
    if (!(STAFF_ROLES as readonly string[]).includes(role)) throw new HttpError(400, "Unknown role");
    assertCanManage(caller, role);
    changes.role = role;
  }
  if (!Object.keys(changes).length) return { ok: true };
  changes.updated_at = new Date().toISOString();
  const { error } = await db.from("profiles").update(changes).eq("user_id", target.user_id);
  if (error) throw new HttpError(500, "Could not update user");
  await audit(db, caller.id, "user_updated", target.user_id,
    { before: { name: target.name, role: target.role }, after: changes }, ip);
  return { ok: true };
}

async function setActive(db: SupabaseClient, caller: Caller, body: Record<string, any>, ip: string) {
  const target = await loadTarget(db, str(body.user_id, 64));
  if (target.user_id === caller.id) throw new HttpError(400, "You cannot deactivate yourself");
  assertCanManage(caller, target.role);
  const active = body.active === true;
  const { error } = await db.from("profiles")
    .update({ active, updated_at: new Date().toISOString() }).eq("user_id", target.user_id);
  if (error) throw new HttpError(500, "Could not update user");
  // A banned user cannot refresh a session; the database already refuses an
  // inactive profile (private.app_role() returns NULL).
  await db.auth.admin.updateUserById(target.user_id, { ban_duration: active ? "none" : "876000h" });
  await audit(db, caller.id, active ? "user_activated" : "user_deactivated", target.user_id,
    { username: target.username }, ip);
  return { ok: true };
}

async function resetPin(db: SupabaseClient, caller: Caller, body: Record<string, any>, ip: string) {
  const target = await loadTarget(db, str(body.user_id, 64));
  assertCanManage(caller, target.role);
  const pinHash = await hashPin(db, typeof body.pin === "string" ? body.pin : "");
  const { error } = await db.from("profiles")
    .update({ pin_hash: pinHash, updated_at: new Date().toISOString() }).eq("user_id", target.user_id);
  if (error) throw new HttpError(500, "Could not save PIN");
  await audit(db, caller.id, "pin_reset", target.user_id, { username: target.username }, ip);
  return { ok: true };
}

async function changeOwnPin(db: SupabaseClient, caller: Caller, body: Record<string, any>, ip: string) {
  if (caller.role === "owner") throw new HttpError(400, "The owner signs in with a password");
  const current = typeof body.current_pin === "string" ? body.current_pin : "";
  const next = typeof body.new_pin === "string" ? body.new_pin : "";
  // Same throttle as login: 5 wrong current PINs lock the account for 5 minutes.
  const { data, error } = await db.rpc("staff_pin_check",
    { p_username: caller.username, p_pin: current, p_ip: ip });
  if (error) throw new HttpError(500, "Could not check PIN");
  const row = Array.isArray(data) ? data[0] : data;
  if (row?.status === "locked") throw new HttpError(429, "Too many wrong PINs. Try again later.");
  if (row?.status !== "ok") throw new HttpError(401, "Current PIN is wrong");
  if (next === current) throw new HttpError(400, "New PIN must be different");
  const pinHash = await hashPin(db, next);
  const { error: upErr } = await db.from("profiles")
    .update({ pin_hash: pinHash, updated_at: new Date().toISOString() }).eq("user_id", caller.id);
  if (upErr) throw new HttpError(500, "Could not save PIN");
  await audit(db, caller.id, "pin_changed", caller.id, { username: caller.username }, ip);
  return { ok: true };
}

async function changeOwnPassword(db: SupabaseClient, caller: Caller, body: Record<string, any>, ip: string) {
  if (caller.role !== "owner") throw new HttpError(403, "Staff use a PIN");
  const current = typeof body.current_password === "string" ? body.current_password : "";
  const next = typeof body.new_password === "string" ? body.new_password : "";
  if (next.length < MIN_PASSWORD) throw new HttpError(400, `Password must be at least ${MIN_PASSWORD} characters`);
  if (next === current) throw new HttpError(400, "New password must be different");
  let probe;
  try {
    probe = await passwordSession(db, caller.email, current, ip, "Current password is wrong");
  } catch (err) {
    if (err instanceof HttpError && err.status === 401) await audit(db, caller.id, "password_change_failed", caller.id, {}, ip);
    throw err;
  }
  await db.auth.admin.signOut(probe.access_token, "local"); // it was only for the check
  const { error } = await db.auth.admin.updateUserById(caller.id, { password: next });
  if (error) throw new HttpError(400, error.message);
  await audit(db, caller.id, "password_changed", caller.id, {}, ip);
  return { ok: true };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST" });
  let body: Record<string, any>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON" });
  }
  const db = admin();
  const ip = clientIp(req);
  try {
    switch (body?.action) {
      case "setup_status": return json(200, await setupStatus(db));
      case "setup_owner": return json(200, await setupOwner(db, body, ip));
      case "pin_login": {
        const r = await pinLogin(db, body, ip);
        return r instanceof Response ? r : json(200, r);
      }
      case "owner_login": return json(200, await ownerLogin(db, body, ip));
    }
    const caller = await requireCaller(req, db);
    switch (body?.action) {
      case "create_staff": return json(200, await createStaff(db, caller, body, ip));
      case "update_staff": return json(200, await updateStaff(db, caller, body, ip));
      case "set_active": return json(200, await setActive(db, caller, body, ip));
      case "reset_pin": return json(200, await resetPin(db, caller, body, ip));
      case "change_own_pin": return json(200, await changeOwnPin(db, caller, body, ip));
      case "change_own_password": return json(200, await changeOwnPassword(db, caller, body, ip));
      default: return json(400, { error: "Unknown action" });
    }
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("crave-auth error", err);
    return json(500, { error: "Server error" });
  }
});
