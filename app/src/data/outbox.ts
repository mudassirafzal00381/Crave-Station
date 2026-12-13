// The outbox: every order, bill, payment, expense and shift made on this device
// is first written here, then sent to the server (sync_push, migration 0025).
// * With internet it is sent at once and the screen waits for the answer.
// * Without internet it stays here with everything the screens and the printer
//   need, and is sent in order as soon as the server answers again.
// The key of an entry is unique in the database, so sending twice is harmless.
import { liveQuery } from 'dexie';
import { create } from 'zustand';
import type { Json } from '../lib/database.types';
import { getBusinessDate } from '../lib/businessDate';
import { deviceLabel } from '../lib/device';
import { localDb, type DeviceRow } from '../lib/localdb';
import { isNoInternet, isOnline } from '../lib/net';
import { isSessionRefused, probe, storedSession } from '../lib/supabase';
import { call } from './api';
import type { BillDetail, Order, Payment, Profile } from './types';

export type EntryKind = 'order' | 'bill' | 'payment' | 'cash' | 'shift';
/** sending: the screen waits for the answer. waiting: no internet. failed: the server refused it. */
export type EntryStatus = 'sending' | 'waiting' | 'failed' | 'sent';

export interface Entry {
  seq?: number;
  key: string;
  kind: EntryKind;
  /** What sync_push gets as data. */
  data: { [k: string]: Json };
  offline: boolean;
  device: string;
  madeBy: string; madeByName: string; madeAt: string;
  /** The same moment in the clock of this device. */
  startedAt: number;
  status: EntryStatus;
  error: string;
  tries: number;
  /** When the server confirmed it, in the clock of this device. */
  sentAt: number;
  /** What people call it: A-0012, Order A7, Gas. */
  label: string;
  amount: number; // paisa
  /** For the screens and the printer until the server has it. */
  order?: Order; paperNo?: string;
  bill?: BillDetail;
  payments?: Payment[];
  /** Payment of a dine-in bill: the table it sets free. */
  tableId?: number | null;
  /** Not sent before this moment: the ticket for the kitchen is being printed. */
  holdUntil?: number;
}

const KEEP_SENT_MS = 3 * 86_400_000;
/** The time the cashier has to print the kitchen ticket here; after that the kitchen printer does it. */
const HOLD_MS = 60_000;
const unsent = (e: Entry) => e.status !== 'sent';

// ── This device ────────────────────────────────────────────────────────────
async function device(): Promise<DeviceRow> {
  return localDb.transaction('rw', localDb.device, async () => {
    const row = await localDb.device.get('me');
    if (row) return row;
    const fresh: DeviceRow = { key: 'me', id: crypto.randomUUID(), series: null, lastBillNo: 0, lastOrderMs: 0, paperDay: '', paperNo: 0, clockOffset: 0 };
    await localDb.device.put(fresh);
    return fresh;
  });
}
export const thisDevice = device;

/** After every sign-in and start with internet: the series of this device, its newest number and the right time. */
export async function registerDevice(): Promise<void> {
  const d = await device();
  const r = (await call('register_device', { p_device_id: d.id, p_name: deviceLabel() })) as { series: string; now: string; last_no: number };
  await localDb.transaction('rw', localDb.device, async () => {
    const cur = await device();
    await localDb.device.update('me', { series: r.series, lastBillNo: Math.max(cur.lastBillNo, Number(r.last_no) || 0), clockOffset: Date.parse(r.now) - Date.now() });
  });
  registered = true;
  // Ask the browser not to clean this up when the disk is full.
  await navigator.storage?.persist?.().catch(() => false);
}

const FIRST = 'This device has not been online with this version yet. Connect it to the internet once and sign in.';

/** Who makes the entries; set by AuthProvider. */
let me: Profile | null = null;
export function setOutboxUser(p: Profile | null) {
  if (p?.userId !== me?.userId) registered = false;
  me = p;
}
/** The server knows that this person works on this device. */
let registered = false;

/** Numbers and time for a new entry. Inside the transaction that also stores the entry: no number is used twice. */
export interface Stamp { orderId: string; billNo: string; madeAt: string; madeByName: string; businessDate: string; madeBy: string }
type Draft = Pick<Entry, 'data' | 'label' | 'amount'> & Partial<Pick<Entry, 'order' | 'paperNo' | 'bill' | 'payments' | 'tableId'>>;

/** Reading this entry's own business day needs the cutoff hour; brand.tsx tells it. */
export const dayRule = { cutoff: 5, timezone: 'Asia/Karachi' };

const pad = (n: number) => String(n).padStart(4, '0');

/**
 * Writes an entry and sends it when there is internet.
 * `build` gets the numbers of this device. Returns the stored entry: status
 * 'sent' with the answer of the server, or 'waiting' when there is no internet.
 * Throws when the server refuses it; nothing is left behind then.
 */
export async function submit(kind: EntryKind, key: string, build: (s: Stamp) => Draft, approval: string | null = null): Promise<{ entry: Entry; answer: unknown }> {
  if (!me) throw new Error('Sign in first');
  const user = me;
  let online = isOnline();
  if (approval && !online) throw new Error('No internet connection: a manager can approve this only with internet.');
  if (!(await device()).series) {
    if (!online) throw new Error(FIRST);
    await registerDevice();
  }
  const entry = await localDb.transaction('rw', localDb.device, localDb.outbox, async () => {
    const old = await localDb.outbox.where('key').equals(key).first();
    if (old) return old;
    const d = await device();
    const now = new Date(Date.now() + d.clockOffset);
    const day = getBusinessDate(now, dayRule.cutoff, dayRule.timezone);
    const next = {
      lastOrderMs: kind === 'order' ? Math.max(now.getTime(), d.lastOrderMs + 1) : d.lastOrderMs,
      lastBillNo: kind === 'bill' ? d.lastBillNo + 1 : d.lastBillNo,
      paperDay: day, paperNo: d.paperDay === day ? d.paperNo : 0,
    };
    await localDb.device.update('me', next);
    const draft = build({
      orderId: `ORD${next.lastOrderMs}${d.series}`, billNo: `${d.series}-${pad(next.lastBillNo)}`,
      madeAt: now.toISOString(), madeBy: user.userId, madeByName: user.name || user.username, businessDate: day,
    });
    const e: Entry = {
      ...draft, key, kind, device: deviceLabel(), madeBy: user.userId, madeByName: user.name || user.username, madeAt: now.toISOString(), startedAt: Date.now(),
      offline: !online, status: online ? 'sending' : 'waiting', error: '', tries: 0, sentAt: 0,
    };
    e.seq = await localDb.outbox.add(e);
    return e;
  });
  // It builds on something that has not arrived yet: it has to wait for its turn.
  const waits = async () => !!waitsFor(entry, await localDb.outbox.where('status').notEqual('sent').toArray());
  if (online && await waits()) {
    if (approval) await sync(); // an approval lasts only minutes: nothing to put aside
    if (!approval || await waits()) online = false;
  }
  if (!online && approval) { await drop(entry); throw new Error('An earlier entry has to be sent first. Open "Waiting entries".'); }
  if (!online) return { entry: await park(entry), answer: null };
  try {
    const answer = await push(entry, approval);
    return { entry: await markSent(entry, answer), answer };
  } catch (e) {
    if (isNoInternet(e) && !approval) return { entry: await park(entry), answer: null };
    // Refused, or approved by a manager whose approval lasts only minutes: the
    // screen stays open, and pressing again with the same key is safe.
    if (entry.offline) { void sync(); throw e; } // it was given out before: it stays, with the reason
    await localDb.outbox.delete(entry.seq!);
    if (!isNoInternet(e)) await releaseBillNo(entry);
    throw isNoInternet(e) ? new Error('The internet stopped while this was sent. Press the button again when it is back.', { cause: e }) : e;
  }
}

async function park(e: Entry): Promise<Entry> {
  await localDb.transaction('rw', localDb.outbox, localDb.device, async () => {
    if (e.kind === 'order' && !e.paperNo) {
      const d = (await localDb.device.get('me'))!;
      await localDb.device.update('me', { paperNo: d.paperNo + 1 });
      e = { ...e, paperNo: `${d.series}${d.paperNo + 1}` };
    }
    if (e.kind === 'order' && e.order) {
      e = { ...e, label: `Order ${e.paperNo}`, order: { ...e.order, paperNo: e.paperNo }, data: { ...e.data, paper_no: e.paperNo ?? '' }, holdUntil: Date.now() + HOLD_MS };
    }
    e = { ...e, offline: true, status: e.status === 'failed' ? 'failed' : 'waiting' };
    await localDb.outbox.put(e);
  });
  void sync();
  return e;
}

async function drop(e: Entry) {
  if (e.offline) return;
  await localDb.outbox.delete(e.seq!);
  await releaseBillNo(e);
}

/** The refused bill was the newest: its number is free again. */
async function releaseBillNo(e: Entry) {
  if (e.kind !== 'bill') return;
  await localDb.transaction('rw', localDb.device, async () => {
    const d = await localDb.device.get('me');
    if (d && e.data.device_no === `${d.series}-${pad(d.lastBillNo)}`) await localDb.device.update('me', { lastBillNo: d.lastBillNo - 1 });
  });
}

// ── Sending ────────────────────────────────────────────────────────────────
const envelope = async (e: Entry, approval: string | null = null) => ({
  key: e.key, kind: e.kind, device_id: (await device()).id, device: e.device, offline: e.offline, made_at: e.madeAt, made_by: e.madeBy, approval, data: e.data,
});
const push = async (e: Entry, approval: string | null = null) => call('sync_push', { p_entry: await envelope(e, approval) });

async function markSent(e: Entry, answer: unknown): Promise<Entry> {
  const sent: Entry = { ...e, status: 'sent', error: '', sentAt: Date.now() };
  // From now on the number of the server is shown as well.
  const r = answer as { invoice_no?: string; device_no?: string | null } | null;
  if (e.bill) {
    const deviceNo = r?.device_no || e.bill.bill.deviceNo;
    // The first try had arrived after all, with the number it had then.
    if (deviceNo !== e.bill.bill.deviceNo) await releaseBillNo(e);
    sent.bill = { ...e.bill, bill: { ...e.bill.bill, invoiceNo: r?.invoice_no ?? '', deviceNo } };
  }
  await localDb.outbox.put(sent);
  return sent;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/** A bill of that order, or a payment of that bill. */
const buildsOn = (e: Entry, x: Entry) =>
  (e.kind === 'bill' && x.kind === 'order' && list(e.data.order_ids).includes(x.order?.id ?? '')) || (e.kind === 'payment' && x.kind === 'bill' && e.data.bill_id === x.key);

/** Earlier entries that the server must have first. A refused opening of the shift holds nothing up: somebody else may have opened it. */
function waitsFor(e: Entry, open: Entry[]): Entry | undefined {
  return open.filter(x => (x.seq ?? 0) < (e.seq ?? Infinity) && x.status !== 'sent').find(x =>
    (x.kind === 'shift' && x.status !== 'failed')
    || buildsOn(e, x)
    // Cash can only leave a drawer it has come into.
    || (e.kind === 'cash' && x.status !== 'failed'));
}

interface SyncState { busy: boolean; entries: Entry[]; /** The session has ended: somebody has to sign in before the rest can be sent. */ signIn: boolean }
export const useOutbox = create<SyncState>(() => ({ busy: false, entries: [], signIn: false }));

/** A page that died before this one was loaded waits for no answer. */
const pageStart = Date.now();
let running: Promise<void> | null = null;
let again = false;
let afterSync: (() => void) | null = null;
/** What to refresh when something has arrived. */
export const onSynced = (fn: (() => void) | null) => { afterSync = fn; };

/** Sends everything that waits, oldest first. Only one tab of this device does it at a time. */
export function sync(): Promise<void> {
  if (running) { again = true; return running; }
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  running = (locks ? locks.request('crave-outbox', { ifAvailable: true }, lock => (lock ? sendAll() : undefined)) : sendAll())
    .catch(e => { console.error('sync:', e); })
    .then(() => { running = null; if (again) { again = false; return sync(); } });
  return running;
}

async function sendAll(): Promise<void> {
  if (!isOnline() || !me || !storedSession()) return;
  const mayOrder = me.role === 'owner' || me.permissions.includes('orders');
  const open = await localDb.outbox.where('status').notEqual('sent').sortBy('seq');
  // 'sending' belongs to a screen that waits for its answer; after a crash nobody does.
  const work = open.filter(e => e.status !== 'sending' || Date.now() - e.startedAt > 30_000 || e.startedAt < pageStart);
  if (!work.length || !mayOrder) return;
  useOutbox.setState({ busy: true });
  let arrived = 0;
  try {
    if (!registered) await registerDevice();
    for (const entry of work) {
      const now = await localDb.outbox.where('status').notEqual('sent').toArray();
      // Another tab, or a manager, may have dealt with it in the meantime.
      const e = now.find(x => x.seq === entry.seq);
      if (!e) continue;
      // Everything after it waits as well: the order of things stays as it was.
      if ((e.holdUntil ?? 0) > Date.now()) return;
      const first = waitsFor(e, now);
      if (first) {
        await localDb.outbox.update(e.seq!, { offline: true, status: 'waiting', error: first.status === 'failed' ? `Waits for ${first.label}` : '' });
        continue;
      }
      const it: Entry = { ...e, offline: true };
      try {
        await markSent(it, await push(it));
        arrived++;
      } catch (err) {
        if (isNoInternet(err)) { await localDb.outbox.update(e.seq!, { offline: true, status: e.status === 'failed' ? 'failed' : 'waiting' }); return; }
        const code = (err as { code?: string }).code ?? '';
        if (code.startsWith('PGRST3') || (err as Error).message.startsWith('permission denied') || isSessionRefused(err)) { useOutbox.setState({ signIn: true }); return; }
        await localDb.outbox.update(e.seq!, { offline: true, status: 'failed', error: (err as Error).message, tries: e.tries + 1 });
      }
    }
    useOutbox.setState({ signIn: false });
    await localDb.outbox.where('status').equals('sent').filter(e => e.sentAt < Date.now() - KEEP_SENT_MS).delete();
  } finally {
    useOutbox.setState({ busy: false });
    if (arrived) afterSync?.();
  }
}

/** A manager takes out an entry the server refuses, with its bill and payment. It stays in the audit log, and the owner is told. */
export async function removeEntry(e: Entry, reason: string): Promise<void> {
  const open = await localDb.outbox.where('status').notEqual('sent').toArray();
  const all = [e];
  for (const x of open) if (all.some(y => buildsOn(x, y))) all.push(x);
  // The last one first: whatever stops this half-way leaves nothing that hangs in the air.
  for (const x of all.reverse()) {
    await call('remove_offline_entry', { p_entry: await envelope(x), p_number: x.label, p_amount: x.amount / 100, p_reason: reason });
    await localDb.outbox.delete(x.seq!);
  }
  afterSync?.();
}

/** Entries that the server answer from `at` does not contain yet. */
export async function localEntries(at: number): Promise<Entry[]> {
  try { return (await localDb.outbox.orderBy('seq').toArray()).filter(e => (unsent(e) ? e.status !== 'sending' : e.sentAt >= at)); } catch { return []; }
}
export async function localEntry(key: string): Promise<Entry | undefined> {
  try { return await localDb.outbox.where('key').equals(key).first(); } catch { return undefined; }
}
/** The kitchen ticket of an order taken without internet is on paper, or will not be printed here. */
export async function kitchenDone(key: string, printed: boolean): Promise<void> {
  await localDb.outbox.where('key').equals(key).modify(e => { if (e.status !== 'sent') { e.data = { ...e.data, printed }; e.holdUntil = 0; } });
  void sync();
}

/** Runs as long as the app is open: watches the outbox, looks for the internet and sends. */
export function startOutbox(): () => void {
  const seen = liveQuery(() => localDb.outbox.orderBy('seq').toArray()).subscribe({ next: entries => useOutbox.setState({ entries }), error: () => undefined });
  let n = 0;
  const tick = async () => {
    n++;
    if (!isOnline()) { await probe(); }
    const { entries } = useOutbox.getState();
    // What was refused is tried again once a minute: a shift may have been opened.
    if (isOnline() && entries.some(e => e.status === 'waiting' || e.status === 'sending' || (e.status === 'failed' && n % 12 === 0))) await sync();
  };
  const timer = setInterval(() => void tick(), 5_000);
  const back = () => { void probe().then(ok => { if (ok) void sync(); }); };
  const away = () => { void probe(); };
  window.addEventListener('online', back);
  window.addEventListener('offline', away);
  return () => { seen.unsubscribe(); clearInterval(timer); window.removeEventListener('online', back); window.removeEventListener('offline', away); };
}
