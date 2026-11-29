import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SECRET = Deno.env.get("KEY_HASH_SECRET")!;
const ADMINS = (Deno.env.get("ADMIN_DISCORD_IDS") ?? "").split(",").map(x => x.trim()).filter(Boolean);
const ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map(x => x.trim()).filter(Boolean);
const db = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

function headers(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && ORIGINS.includes(origin) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin", "Content-Type": "application/json", "Cache-Control": "no-store"
  };
}
function reply(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}
async function digest(value: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function discordBotAuthorized(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\\s+/i, "");
  if (!token || token.length < 32) return false;
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  const hash = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  const { data, error } = await db.from("bot_api_credentials")
    .select("name").eq("name", "discord-worker")
    .eq("secret_sha256", hash).eq("is_active", true).maybeSingle();
  return !error && Boolean(data);
}

async function requireAdmin(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Authentication required");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new Error("Invalid session");
  const identity = (data.user.identities ?? []).find((x: any) => x.provider === "discord") as any;
  const discordId = String(identity?.identity_data?.sub ?? identity?.identity_data?.provider_id ?? identity?.identity_id ?? "");
  if (!discordId || !ADMINS.includes(discordId)) throw new Error("Not authorized");
  return discordId;
}
function validRawUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.hostname === "raw.githubusercontent.com" && !parsed.username && !parsed.password;
  } catch { return false; }
}

Deno.serve(async req => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: headers(origin) });
  if (req.method !== "POST") return new Response("Nothing Here LOL", { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  try {
    if (!SUPABASE_URL || !SERVICE || !SECRET) return reply({ error: "Server not configured" }, 500, origin);
    const body = await req.json();
    const action = String(body.action ?? "");

    if (action === "discord_issue_code") {
      if (!(await discordBotAuthorized(req))) return reply({ success: false, error: "Unauthorized" }, 401, origin);
      const scriptId = String(body.script_id ?? "");
      const discordId = String(body.discord_id ?? "");
      if (!/^\\d{17,20}$/.test(discordId) || !/^[0-9a-f-]{36}$/i.test(scriptId)) {
        return reply({ success: false, error: "Invalid request" }, 400, origin);
      }
      const { data: script, error } = await db.from("protected_lua_scripts")
        .select("id,enabled").eq("id", scriptId).maybeSingle();
      if (error) throw error;
      if (!script?.enabled) return reply({ success: false, error: "Script unavailable" }, 404, origin);
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const code = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
      const { error: insertError } = await db.from("protected_lua_handoffs").insert({
        code_hash: await digest(code), script_id: script.id,
        expires_at: null, is_permanent: true
      });
      if (insertError) throw insertError;
      await db.from("protected_lua_access_log").insert({
        script_id: script.id, outcome: "code_issued",
        detail: { discord_user_id: discordId, permanent: true, source: "discord_worker" }
      });
      return reply({ success: true, code, permanent: true }, 200, origin);
    }

    if (action === "redeem") {
      const code = String(body.code ?? "").trim();
      if (!/^[a-f0-9]{64}$/i.test(code)) {
        await db.from("protected_lua_access_log").insert({ outcome: "denied", detail: { reason: "invalid_code" } });
        return reply({ error: "Invalid or expired access code" }, 403, origin);
      }
      const codeHash = await digest(code);
      const { data: handoff, error } = await db.from("protected_lua_handoffs")
        .select("id,script_id,expires_at,used_at,is_permanent")
        .eq("code_hash", codeHash).maybeSingle();
      if (error) throw error;

      const expired = handoff?.expires_at && new Date(handoff.expires_at).getTime() <= Date.now();
      const alreadyUsedOneTime = handoff?.used_at && handoff?.is_permanent !== true;
      if (!handoff || expired || alreadyUsedOneTime) {
        await db.from("protected_lua_access_log").insert({
          script_id: handoff?.script_id ?? null,
          outcome: "denied",
          detail: { reason: "expired_or_used_code" }
        });
        return reply({ error: "Invalid, expired, or already-used access code" }, 403, origin);
      }

      // Permanent codes are reusable. Legacy 90-second codes remain single-use.
      if (handoff.is_permanent !== true) {
        const { data: claimed, error: claimError } = await db.from("protected_lua_handoffs")
          .update({ used_at: new Date().toISOString() })
          .eq("id", handoff.id).is("used_at", null)
          .gt("expires_at", new Date().toISOString()).select("id").maybeSingle();
        if (claimError) throw claimError;
        if (!claimed) return reply({ error: "This one-time code has already been used or expired" }, 403, origin);
      }

      const { data: script, error: scriptError } = await db.from("protected_lua_scripts")
        .select("id,name,raw_url,enabled").eq("id", handoff.script_id).maybeSingle();
      if (scriptError) throw scriptError;
      if (!script || !script.enabled || !validRawUrl(script.raw_url)) {
        await db.from("protected_lua_access_log").insert({
          script_id: handoff.script_id, outcome: "denied", detail: { reason: "script_unavailable" }
        });
        return reply({ error: "Script unavailable" }, 404, origin);
      }
      const upstream = await fetch(script.raw_url, { headers: { "Accept": "text/plain" }, redirect: "error" });
      if (!upstream.ok) throw new Error("Upstream script could not be retrieved");
      const source = await upstream.text();
      if (!source || source.length > 2_000_000) throw new Error("Script is empty or exceeds the 2 MB limit");
      await db.from("protected_lua_access_log").insert({
        script_id: script.id, outcome: "delivered", detail: { name: script.name, permanent_code: handoff.is_permanent === true }
      });
      return reply({ success: true, name: script.name, source }, 200, origin);
    }

    const adminId = await requireAdmin(req);
    if (action === "list_scripts") {
      const { data, error } = await db.from("protected_lua_scripts")
        .select("id,name,raw_url,enabled,created_at,updated_at").order("created_at", { ascending: false });
      if (error) throw error;
      return reply({ scripts: data ?? [] }, 200, origin);
    }
    if (action === "save_script") {
      const id = String(body.id ?? ""), name = String(body.name ?? "").trim(), rawUrl = String(body.raw_url ?? "").trim();
      if (!name || name.length > 100 || !validRawUrl(rawUrl)) return reply({ error: "Enter a name and a valid raw.githubusercontent.com URL" }, 400, origin);
      const values = { name, raw_url: rawUrl, enabled: body.enabled !== false, updated_at: new Date().toISOString() };
      const result = id
        ? await db.from("protected_lua_scripts").update(values).eq("id", id).select("id").single()
        : await db.from("protected_lua_scripts").insert(values).select("id").single();
      if (result.error) throw result.error;
      return reply({ success: true, id: result.data.id }, 200, origin);
    }
    if (action === "delete_script") {
      const { error } = await db.from("protected_lua_scripts").delete().eq("id", String(body.id ?? ""));
      if (error) throw error;
      return reply({ success: true }, 200, origin);
    }
    if (action === "issue_code") {
      const { data: script, error } = await db.from("protected_lua_scripts")
        .select("id,enabled").eq("id", String(body.id ?? "")).maybeSingle();
      if (error) throw error;
      if (!script?.enabled) return reply({ error: "Script not found or disabled" }, 404, origin);

      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const code = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
      const { error: insertError } = await db.from("protected_lua_handoffs").insert({
        code_hash: await digest(code), script_id: script.id, expires_at: null, is_permanent: true
      });
      if (insertError) throw insertError;
      await db.from("protected_lua_access_log").insert({
        script_id: script.id, outcome: "code_issued",
        detail: { admin_discord_id: adminId, permanent: true }
      });
      return reply({ code, permanent: true }, 200, origin);
    }
    return reply({ error: "Unknown action" }, 400, origin);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Request failed";
    const status = msg.includes("Authentication") || msg.includes("Invalid session") ? 401 : msg.includes("Not authorized") ? 403 : 500;
    return reply({ error: status === 500 ? "Request failed" : msg }, status, origin);
  }
});