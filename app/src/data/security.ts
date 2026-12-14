// The second sign-in step, signed-in devices and the age of the backup
// (migrations 0026 and 0027). Codes of the authenticator app are checked by
// Supabase Auth itself; what a session may do is decided by the database.
import { deviceLabel } from '../lib/device';
import { isNoInternet } from '../lib/net';
import { callAuthFunction, supabase } from '../lib/supabase';
import { call } from './api';

type Raw = Record<string, unknown>;

export type SessionState = 'ok' | 'code_needed' | 'ended';
export interface MySession { state: SessionState; twoFactor: boolean; codesLeft: number | null }
/** What the server thinks of the session of this device. */
export async function fetchMySession(): Promise<MySession> {
  const r = (await call('my_session', { p_device: deviceLabel() })) as Raw;
  return { state: r.state as SessionState, twoFactor: !!r.two_factor, codesLeft: r.codes_left == null ? null : Number(r.codes_left) };
}

// ── Authenticator app ──────────────────────────────────────────────────────
export interface Enrolment { factorId: string; qr: string; secret: string; uri: string }

/** Starts a new authenticator; it counts only after the first right code. */
export async function startEnrolment(business: string): Promise<Enrolment> {
  const factors = await supabase.auth.mfa.listFactors();
  if (factors.error) throw new Error(factors.error.message);
  // Left over from a setup that was not finished.
  for (const f of factors.data.all.filter(x => x.status !== 'verified')) await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', issuer: `${business} POS`, friendlyName: `${deviceLabel()} ${new Date().toISOString().slice(0, 19)}` });
  if (error) throw new Error(error.message);
  return { factorId: data.id, qr: qrImage(data.totp.qr_code), secret: data.totp.secret, uri: data.totp.uri };
}

/** The picture as Supabase sends it contains plain SVG, whose # signs some browsers cut off. */
export function qrImage(src: string): string {
  const at = src.indexOf('<svg');
  return at >= 0 ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(src.slice(at))}` : src;
}

export const cleanCode = (s: string) => s.replace(/\D/g, '').slice(0, 6);

async function verify(factorId: string, code: string): Promise<void> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (!error) return;
  if (isNoInternet(error)) throw new Error('No internet connection. Try again when it is back.');
  if (error.status === 429) throw new Error('Too many tries. Wait a few minutes.');
  if (error.code === 'mfa_verification_failed' || error.code === 'mfa_challenge_expired' || /invalid totp/i.test(error.message)) {
    await call('wrong_code').catch(() => undefined); // the owner is told after five
    throw new Error('Wrong code. Type the newest code; the clock of the phone must be right.');
  }
  throw new Error(error.message);
}

/** First right code of a new authenticator: it counts from now on, an older one no longer. Returns the new recovery codes. */
export async function finishEnrolment(factorId: string, code: string): Promise<string[]> {
  await verify(factorId, code);
  const factors = await supabase.auth.mfa.listFactors();
  if (factors.error) throw new Error(factors.error.message);
  for (const f of factors.data.all.filter(x => x.id !== factorId)) {
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    if (error) throw new Error(`The new authenticator works, but the old one could not be removed: ${error.message}`);
  }
  return newRecoveryCodes();
}

export async function signInWithCode(code: string): Promise<void> {
  const factors = await supabase.auth.mfa.listFactors();
  if (factors.error) throw new Error(factors.error.message);
  const f = factors.data.totp[0];
  if (!f) throw new Error('No authenticator app is set up for this account');
  await verify(f.id, code);
}

export async function newRecoveryCodes(): Promise<string[]> {
  return (await call('new_recovery_codes')) as string[];
}
export async function signInWithRecoveryCode(code: string): Promise<void> {
  const r = (await call('use_recovery_code', { p_code: code })) as { result: string };
  if (r.result === 'locked') throw new Error('Too many wrong recovery codes. Try again in 15 minutes.');
  if (r.result !== 'ok') throw new Error('This recovery code is wrong or was used before.');
}
/** Without an id: the own one. The owner may do it for a manager. */
export async function turnOffTwoFactor(userId: string | null): Promise<void> {
  await call('turn_off_two_factor', { p_user: userId });
}

// ── Devices ────────────────────────────────────────────────────────────────
export interface SignedInDevice { id: string; userId: string; name: string; role: string; device: string; browser: string; ip: string; startedAt: string; lastSeen: string; current: boolean }
export interface SecurityOverview {
  devices: SignedInDevice[];
  /** Only for the owner. */
  people: { userId: string; name: string; role: string; twoFactor: boolean }[] | null;
  failed: { at: string; username: string; reason: string; ip: string }[] | null;
}
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
export async function fetchSecurity(): Promise<SecurityOverview> {
  const r = (await call('list_sessions')) as { sessions: Raw[]; people: Raw[] | null; failed: Raw[] | null };
  return {
    devices: r.sessions.map(s => ({ id: str(s.id), userId: str(s.user_id), name: str(s.name), role: str(s.role), device: str(s.device), browser: browserName(str(s.user_agent)), ip: str(s.ip),
      startedAt: str(s.started_at), lastSeen: str(s.last_seen), current: !!s.current })),
    people: r.people?.map(p => ({ userId: str(p.user_id), name: str(p.name), role: str(p.role), twoFactor: !!p.two_factor })) ?? null,
    failed: r.failed?.map(f => ({ at: str(f.at), username: str(f.username), reason: str(f.reason), ip: str(f.ip) })) ?? null,
  };
}
/** null = every other device of the caller. */
export async function endSession(id: string | null): Promise<number> {
  return Number(await call('end_session', { p_session: id }));
}

/** 'Chrome on Windows' out of what a browser calls itself. */
export function browserName(ua: string): string {
  const first = (names: [RegExp, string][]) => names.find(([re]) => re.test(ua))?.[1] ?? '';
  const app = first([[/Electron/, 'Desktop app'], [/Edg/, 'Edge'], [/SamsungBrowser/, 'Samsung browser'], [/OPR/, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]);
  const os = first([[/Android/, 'Android'], [/iPhone|iPad/, 'iPhone or iPad'], [/Windows/, 'Windows'], [/Mac OS/, 'Mac'], [/Linux/, 'Linux']]);
  return [app, os].filter(Boolean).join(' on ');
}

// ── Backup ─────────────────────────────────────────────────────────────────
export interface BackupStatus { lastOk: string | null; late: boolean; restoreTested: boolean; sizeBytes: number; failed: { at: string; note: string } | null }
export async function fetchBackupStatus(): Promise<BackupStatus> {
  const r = (await call('backup_status')) as Raw;
  return { lastOk: (r.last_ok as string | null) ?? null, late: !!r.late, restoreTested: !!r.restore_tested, sizeBytes: Number(r.size_bytes ?? 0),
    failed: (r.failed as { at: string; note: string } | null) ?? null };
}

export async function changeOwnPassword(current: string, next: string): Promise<void> {
  await callAuthFunction('change_own_password', { current_password: current, new_password: next });
}
