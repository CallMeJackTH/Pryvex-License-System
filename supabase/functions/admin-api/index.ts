// PRYVEX Admin Dashboard API. Separate from license-api; never returns keys or hashes.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const list = (name: string) => (Deno.env.get(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OWNERS = list("OWNER_DISCORD_IDS");
const ENV_ADMINS = list("ADMIN_DISCORD_IDS");
const ORIGINS = list("ALLOWED_ORIGINS");
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const SNOWFLAKE = /^\d{17,20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 25;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
type Actor = { id: string; role: "owner" | "admin" };

// Identity comes only from the verified Supabase session, never from the request body or user_metadata.
async function authorize(req: Request): Promise<Actor> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  if (!token) throw new HttpError(401, "Authentication required");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Invalid session");
  const identity = (data.user.identities ?? []).find((i: any) => i.provider === "discord") as any;
  const id = String(identity?.identity_data?.provider_id ?? identity?.identity_data?.sub ?? "");
  if (!SNOWFLAKE.test(id)) throw new HttpError(403, "Sign in with Discord");
  if (OWNERS.includes(id)) return { id, role: "owner" };
  if (ENV_ADMINS.includes(id)) return { id, role: "admin" };
  const found = await db.from("dashboard_admins").select("discord_id").eq("discord_id", id).is("revoked_at", null).maybeSingle();
  if (found.error) throw new HttpError(503, "Admin directory unavailable. Apply the dashboard migration.");
  if (!found.data) throw new HttpError(403, "This Discord account is not authorized");
  return { id, role: "admin" };
}

function must<T extends { error: any }>(result: T): T {
  if (result.error) { console.error(result.error); throw new HttpError(500, "Database request failed"); }
  return result;
}

// Written BEFORE each change: if it cannot be recorded, nothing changes.
async function audit(actor: Actor, action: string, target: string, detail: Record<string, unknown> = {}) {
  const { error } = await db.from("dashboard_audit_log")
    .insert({ actor_discord_id: actor.id, actor_role: actor.role, action, target, detail });
  if (error) throw new HttpError(503, "Audit log unavailable. Nothing was changed.");
}

async function licenseEvent(license_id: string, event_type: string, detail: Record<string, unknown>) {
  const { error } = await db.from("license_events").insert({ license_id, event_type, detail });
  if (error) console.error("license_events insert failed", error);
}

async function fetchAll(query: () => any, cap = 10000) {
  const rows: any[] = [];
  for (let from = 0; from < cap; from += 1000) {
    const { data } = must(await query().range(from, from + 999)) as any;
    rows.push(...data);
    if (data.length < 1000) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

const count = () => db.from("license_keys").select("id", { count: "exact", head: true });
const notExpired = () => `expires_at.is.null,expires_at.gt.${new Date().toISOString()}`;

async function run(action: string, body: any, actor: Actor) {
  if (action === "me") return { discord_id: actor.id, role: actor.role };

  if (action === "overview") {
    const now = new Date().toISOString();
    const results = await Promise.all([
      count(), count().eq("status", "active").or(notExpired()), count().eq("status", "active").lte("expires_at", now),
      count().eq("status", "disabled"), count().eq("status", "banned"),
      count().not("bound_device_hash", "is", null), count().is("discord_id_label", null),
    ]);
    const [total, active, expired, disabled, banned, bound, unlinked] = results.map((r: any) => must(r).count ?? 0);
    // Optional table: it is not defined in the repository, so tolerate its absence.
    const live: any = await db.from("license_active_sessions").select("session_id", { count: "exact", head: true })
      .gte("last_seen_at", new Date(Date.now() - 60_000).toISOString());
    return { stats: { total, active, expired, disabled, banned, bound, unlinked, live: live.error ? null : live.count ?? 0 } };
  }

  if (action === "licenses") {
    const page = Math.max(0, Math.floor(Number(body.page) || 0));
    const status = String(body.status ?? "all");
    const q = String(body.q ?? "").trim().toUpperCase();
    if (q && !/^[A-Z0-9-]{1,64}$/.test(q)) throw new HttpError(400, "Search by key prefix or Discord ID");
    let query: any = db.from("license_keys").select(
      "id,key_prefix,status,expires_at,bound_device_hash,discord_id_label,created_at,last_verified_at", { count: "exact" });
    if (["active", "disabled", "banned"].includes(status)) query = query.eq("status", status);
    if (status === "active") query = query.or(notExpired());
    if (status === "expired") query = query.eq("status", "active").lte("expires_at", new Date().toISOString());
    // A pasted full key is cut to the stored 16-character prefix.
    if (q) query = SNOWFLAKE.test(q) ? query.eq("discord_id_label", q) : query.ilike("key_prefix", `%${q.slice(0, 16)}%`);
    const res: any = must(await query.order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1));
    return { page, page_size: PAGE, total: res.count ?? 0,
      licenses: res.data.map(({ bound_device_hash, ...l }: any) => ({ ...l, device_bound: Boolean(bound_device_hash) })) };
  }

  if (action === "customers") {
    const keys = await fetchAll(() => db.from("license_keys").select("id,status,discord_id_label,created_at")
      .not("discord_id_label", "is", null).order("created_at", { ascending: false }));
    const redeems = await fetchAll(() => db.from("license_events").select("license_id,detail")
      .eq("event_type", "discord_redeem").order("created_at", { ascending: false }));
    const proven = new Set(redeems.rows.map((e) => `${e.license_id}:${e.detail?.discord_user_id}`));
    const customers = new Map<string, any>();
    for (const k of keys.rows) {
      const id = String(k.discord_id_label);
      if (!SNOWFLAKE.test(id)) continue;
      const c = customers.get(id) ?? { discord_id: id, keys: 0, active: 0, redeemed: 0 };
      c.keys++;
      if (k.status === "active") c.active++;
      if (proven.has(`${k.id}:${id}`)) c.redeemed++;
      customers.set(id, c);
    }
    return { customers: [...customers.values()], truncated: keys.truncated || redeems.truncated };
  }

  if (action === "activity") {
    const events: any = must(await db.from("license_events").select("license_id,event_type,created_at")
      .not("event_type", "eq", "verify_success").order("created_at", { ascending: false }).limit(50));
    const log: any = must(await db.from("dashboard_audit_log").select("actor_discord_id,actor_role,action,target,detail,created_at")
      .order("created_at", { ascending: false }).limit(50));
    return { events: events.data, audit: log.data };
  }

  if (action === "reset_device" || action === "set_status") {
    const id = String(body.license_id ?? "");
    if (!UUID.test(id)) throw new HttpError(400, "Invalid license ID");
    const current: any = must(await db.from("license_keys").select("id,status").eq("id", id).maybeSingle()).data;
    if (!current) throw new HttpError(404, "License not found");
    const now = new Date().toISOString();
    if (action === "reset_device") {
      await audit(actor, action, id);
      must(await db.from("license_keys").update({ bound_device_hash: null, updated_at: now }).eq("id", id));
      await licenseEvent(id, "admin_reset_device", { by: actor.id });
      return { success: true };
    }
    const status = String(body.status ?? "");
    if (!["active", "disabled", "banned"].includes(status)) throw new HttpError(400, "Invalid status");
    if ((status === "banned" || current.status === "banned") && actor.role !== "owner") {
      throw new HttpError(403, "Only an Owner can ban or unban");
    }
    const change = { from: current.status, to: status };
    await audit(actor, action, id, change);
    const updated: any = must(await db.from("license_keys").update({ status, updated_at: now })
      .eq("id", id).eq("status", current.status).select("id").maybeSingle());
    if (!updated.data) throw new HttpError(409, "The license changed meanwhile. Refresh and retry.");
    await licenseEvent(id, "admin_set_status", { ...change, by: actor.id });
    return { success: true };
  }

  if (action.startsWith("team_")) {
    if (actor.role !== "owner") throw new HttpError(403, "Owner access required");
    if (action === "team_list") {
      const rows: any = must(await db.from("dashboard_admins").select("discord_id,label,added_by,added_at")
        .is("revoked_at", null).order("added_at", { ascending: false }));
      return { members: [
        ...OWNERS.map((discord_id) => ({ discord_id, role: "owner", source: "secret" })),
        ...ENV_ADMINS.filter((i) => !OWNERS.includes(i)).map((discord_id) => ({ discord_id, role: "admin", source: "secret" })),
        ...rows.data.filter((r: any) => !OWNERS.includes(r.discord_id) && !ENV_ADMINS.includes(r.discord_id))
          .map((r: any) => ({ ...r, role: "admin", source: "dashboard" })),
      ] };
    }
    const id = String(body.discord_id ?? "").trim();
    if (!SNOWFLAKE.test(id)) throw new HttpError(400, "Enter a 17 to 20 digit Discord ID");
    if (OWNERS.includes(id) || ENV_ADMINS.includes(id)) throw new HttpError(409, "This account is managed in server secrets");
    if (action === "team_add") {
      await audit(actor, action, id);
      must(await db.from("dashboard_admins").upsert({ discord_id: id, label: String(body.label ?? "").trim().slice(0, 80) || null,
        added_by: actor.id, added_at: new Date().toISOString(), revoked_at: null, revoked_by: null }, { onConflict: "discord_id" }));
      return { success: true };
    }
    if (action === "team_revoke") {
      await audit(actor, action, id);
      const gone: any = must(await db.from("dashboard_admins").update({ revoked_at: new Date().toISOString(), revoked_by: actor.id })
        .eq("discord_id", id).is("revoked_at", null).select("discord_id").maybeSingle());
      if (!gone.data) throw new HttpError(404, "No active admin with that ID");
      return { success: true };
    }
  }
  throw new HttpError(400, "Unknown action");
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const headers = {
    "Access-Control-Allow-Origin": origin && ORIGINS.includes(origin) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store", "Content-Type": "application/json", "Vary": "Origin",
  };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new HttpError(500, "Server is not configured");
    const actor = await authorize(req);
    const body = await req.json().catch(() => { throw new HttpError(400, "Invalid JSON"); });
    return json(await run(String(body?.action ?? ""), body, actor));
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "Request failed" }, 500);
  }
});
