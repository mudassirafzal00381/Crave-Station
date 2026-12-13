// What push-alerts does, without Deno or Supabase in it, so that the tests of
// app/ run the same code. index.ts connects it to the project.
import { sendPush, type Target, type Vapid } from "./webpush.ts";

export interface Job { kind: string; message: string; business: string; targets: Target[] }
export interface Deps {
  vapid: Vapid | null;
  hookSecret: string;
  /** The user of this access token, or null. */
  userOf(token: string): Promise<string | null>;
  job(alertId: number | null, userId: string | null): Promise<Job | null>;
  gone(endpoints: string[]): Promise<void>;
  send?: typeof fetch;
}

const TITLE: Record<string, string> = { cash_shortage: "Cash shortage", void: "Bill voided", refund: "Refund", large_discount: "Large discount", offline_price: "Made without internet", offline_removed: "Entry removed", failed_login: "Wrong sign-ins", recovery_code: "Recovery code used", backup_failed: "Backup failed", test: "Test" };
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** Takes the same time however many characters are right. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))));
  let diff = 0;
  for (let i = 0; i < x!.length; i++) diff |= x![i]! ^ y![i]!;
  return diff === 0 && b.length > 0;
}

async function deliver(d: Deps, job: Job, tag: string): Promise<number> {
  const message = JSON.stringify({ title: `${TITLE[job.kind] ?? "Alert"} - ${job.business}`, body: job.message.slice(0, 500), tag });
  const results = await Promise.all(job.targets.map((t) => sendPush(message, t, d.vapid!, d.send)));
  const gone = job.targets.filter((_, i) => results[i] === "gone").map((t) => t.endpoint);
  if (gone.length) await d.gone(gone);
  return results.filter((r) => r === "sent").length;
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST" });
  let body: { action?: string; table?: string; type?: string; record?: { id?: unknown } };
  try { body = await req.json(); } catch { return json(400, { error: "Bad request" }); }
  if (body === null || typeof body !== "object") return json(400, { error: "Bad request" });

  // The database webhook on owner_alerts. It only says which alert is new; the
  // text and the phones are read from the database here.
  const secret = req.headers.get("x-push-secret");
  if (secret !== null) {
    if (!(await sameSecret(secret, d.hookSecret))) return json(401, { error: "Not allowed" });
    if (!d.vapid) return json(503, { error: "The VAPID keys are missing" });
    const id = Number(body.record?.id);
    if (body.table !== "owner_alerts" || body.type !== "INSERT" || !Number.isSafeInteger(id) || id <= 0) return json(200, { sent: 0 });
    const job = await d.job(id, null);
    return json(200, { sent: job ? await deliver(d, job, `alert-${id}`) : 0 });
  }

  const user = await d.userOf((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (!user) return json(401, { error: "Please sign in" });
  if (body.action === "key") return json(200, { key: d.vapid?.publicKey ?? null });
  if (body.action === "test") {
    if (!d.vapid) return json(503, { error: "Messages are not set up" });
    const job = await d.job(null, user);
    return json(200, { sent: job ? await deliver(d, job, "test") : 0 });
  }
  return json(400, { error: "Unknown action" });
}
