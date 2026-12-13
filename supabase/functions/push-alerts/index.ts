// push-alerts: messages to the owner's phone for new rows in owner_alerts
// (Phase 9). Optional; set up as described in docs/OWNER-DASHBOARD.md.
//
// Deployed with verify_jwt = false, because the database webhook has no user:
// it proves itself with the secret header x-push-secret, and every other action
// checks the caller's access token itself.
//
// Secrets the owner sets (Supabase → Edge Functions → Secrets):
//   PUSH_VAPID_PUBLIC_KEY, PUSH_VAPID_PRIVATE_KEY, PUSH_CONTACT, PUSH_HOOK_SECRET
import { createClient } from "npm:@supabase/supabase-js@2";
import { handle, type Job } from "./handler.ts";

const env = (name: string) => Deno.env.get(name) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const keys = { publicKey: env("PUSH_VAPID_PUBLIC_KEY"), privateKey: env("PUSH_VAPID_PRIVATE_KEY"), subject: env("PUSH_CONTACT") };

Deno.serve((req) =>
  handle(req, {
    vapid: keys.publicKey && keys.privateKey && keys.subject ? keys : null,
    hookSecret: env("PUSH_HOOK_SECRET"),
    async userOf(token) {
      if (!token) return null;
      const { data, error } = await admin.auth.getUser(token);
      return error ? null : data.user.id;
    },
    async job(alertId, userId) {
      const { data, error } = await admin.rpc("push_job", { p_alert_id: alertId, p_user: userId });
      if (error) throw error;
      return data as Job | null;
    },
    async gone(endpoints) {
      const { error } = await admin.rpc("push_gone", { p_endpoints: endpoints });
      if (error) console.error("push_gone", error.message);
    },
  }).catch((e) => {
    console.error("push-alerts", (e as Error).message);
    return new Response(JSON.stringify({ error: "Server error" }), { status: 500, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
  })
);
