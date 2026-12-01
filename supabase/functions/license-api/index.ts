import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const KEY_HASH_SECRET = Deno.env.get("KEY_HASH_SECRET")!;
const DEVICE_HASH_SECRET = Deno.env.get("DEVICE_HASH_SECRET")!;
const LICENSE_ENCRYPTION_SECRET = Deno.env.get("LICENSE_ENCRYPTION_SECRET")!;
const ADMIN_DISCORD_IDS = (Deno.env.get("ADMIN_DISCORD_IDS") ?? "")
  .split(",").map((s) => s.trim()).filter(Boolean);
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
  .split(",").map((s) => s.trim()).filter(Boolean);

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function corsHeaders(origin: string | null) {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : "null";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}

function json(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(origin) });
}

async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function encryptionKey() {
  if (!LICENSE_ENCRYPTION_SECRET) throw new Error("License encryption is not configured");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(LICENSE_ENCRYPTION_SECRET));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

// Keys remain HMAC-hashed for verification and are also AES-GCM encrypted
// so an authenticated administrator can view/copy them later.
async function encryptLicenseKey(value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, await encryptionKey(), new TextEncoder().encode(value),
  );
  return `${toBase64(iv)}.${toBase64(new Uint8Array(encrypted))}`;
}

async function decryptLicenseKey(value: string): Promise<string> {
  const [ivPart, encryptedPart] = value.split(".");
  if (!ivPart || !encryptedPart) throw new Error("Stored license key has an invalid format");
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(ivPart) }, await encryptionKey(), fromBase64(encryptedPart),
  );
  return new TextDecoder().decode(decrypted);
}


async function discordBotAuthorized(req: Request): Promise<boolean> {
  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  // Keep the legacy Node bot compatible while the Worker uses its dedicated credential.
  if (token && token === SERVICE_ROLE_KEY) return true;
  if (!token || token.length < 32) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const { data, error } = await db.from("bot_api_credentials")
    .select("name").eq("name", "discord-worker")
    .eq("secret_sha256", hash).eq("is_active", true).maybeSingle();
  return !error && Boolean(data);
}

function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const raw = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `PRYVEX-${raw.slice(0, 8)}-${raw.slice(8, 16)}-${raw.slice(16, 24)}`;
}

async function requireAdmin(req: Request) {
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new Error("Authentication required");

  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new Error("Invalid session");

  const discordIdentity = (data.user.identities ?? []).find((identity: any) =>
    identity.provider === "discord"
  ) as any;
  const discordId = String(
    discordIdentity?.identity_data?.sub ??
    discordIdentity?.identity_data?.provider_id ??
    discordIdentity?.identity_id ??
    ""
  );

  if (!discordId || !ADMIN_DISCORD_IDS.includes(discordId)) {
    throw new Error("Not authorized");
  }
  return data.user;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders(origin) });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, origin);

  try {
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !KEY_HASH_SECRET || !DEVICE_HASH_SECRET || !LICENSE_ENCRYPTION_SECRET) {
      return json({ error: "Server is not configured" }, 500, origin);
    }
    const body = await req.json();
    const action = String(body.action ?? "");

    if (action === "verify") {
      const licenseKey = String(body.key ?? "").trim().toUpperCase();
      const deviceId = String(body.device_id ?? "").trim();
      // Discord ownership is established only by the authenticated bot Redeem flow.
      // Never trust Discord IDs supplied by the Lua client.
      const discordLabel = null;

      if (!/^PRYVEX-[A-Z0-9-]{12,64}$/.test(licenseKey)) {
        return json({ valid: false, code: "KEY_INVALID", error: "Invalid license key" }, 400, origin);
      }
      if (deviceId.length < 8 || deviceId.length > 256) {
        return json({ valid: false, code: "DEVICE_INVALID", error: "Invalid device identifier" }, 400, origin);
      }

      const keyHash = await hmacHex(KEY_HASH_SECRET, licenseKey);
      const deviceHash = await hmacHex(DEVICE_HASH_SECRET, deviceId);

      // Check the stored record first so the client receives an accurate reason.
      const { data: license, error: lookupError } = await db.from("license_keys")
        .select("id,status,expires_at,bound_device_hash,plan")
        .eq("key_hash", keyHash)
        .maybeSingle();
      if (lookupError) throw lookupError;

      if (!license) {
        const { data: revoked, error: revokedError } = await db.from("license_key_revocations")
          .select("key_hash").eq("key_hash", keyHash).maybeSingle();
        if (revokedError) throw revokedError;
        return json({
          valid: false,
          code: revoked ? "KEY_DELETED" : "KEY_INVALID",
          error: revoked ? "This license key has been deleted" : "License key not found"
        }, 403, origin);
      }

      if (license.status === "disabled") {
        return json({ valid: false, code: "KEY_DISABLED", error: "This license key is disabled" }, 403, origin);
      }
      if (license.status === "banned") {
        return json({ valid: false, code: "KEY_BANNED", error: "This license key is banned" }, 403, origin);
      }
      if (license.expires_at && new Date(license.expires_at).getTime() <= Date.now()) {
        return json({ valid: false, code: "KEY_EXPIRED", error: "This license key has expired" }, 403, origin);
      }
      if (license.bound_device_hash && license.bound_device_hash !== deviceHash) {
        return json({ valid: false, code: "DEVICE_MISMATCH", error: "License key is bound to another device" }, 403, origin);
      }

      const { data, error } = await db.rpc("claim_license_device", {
        p_key_hash: keyHash,
        p_device_hash: deviceHash,
        p_discord_id_label: discordLabel,
      });
      if (error) throw error;

      const row = data?.[0];
      if (!row) {
        return json({ valid: false, code: "KEY_INVALID", error: "License verification failed" }, 403, origin);
      }

      // Register this Roblox client session for the admin's live-user list.
      const sessionId = String(body.session_id ?? "");
      const robloxUsername = String(body.roblox_username ?? "").trim().slice(0, 32);
      const robloxDisplayName = String(body.roblox_display_name ?? body.roblox_username ?? "").trim().slice(0, 64);
      const robloxUserId = Number(body.roblox_user_id ?? 0);
      if (/^[0-9a-f-]{36}$/i.test(sessionId) && robloxUsername) {
        const { data: liveSession, error: sessionError } = await db
          .from("license_active_sessions")
          .upsert({
            session_id: sessionId,
            license_id: row.license_id,
            device_hash: deviceHash,
            roblox_user_id: Number.isSafeInteger(robloxUserId) && robloxUserId > 0 ? robloxUserId : null,
            roblox_username: robloxUsername,
            roblox_display_name: robloxDisplayName,
            place_id: Number.isSafeInteger(Number(body.place_id)) && Number(body.place_id) > 0 ? Number(body.place_id) : null,
            game_id: String(body.game_id ?? "").slice(0, 128) || null,
            last_seen_at: new Date().toISOString()
          }, { onConflict: "session_id" })
          .select("session_id")
          .single();
        if (sessionError) throw sessionError;

        if (Number.isSafeInteger(robloxUserId) && robloxUserId > 0) {
          const { error: historyError } = await db.from("license_player_history").upsert({
            roblox_user_id: robloxUserId,
            roblox_username: robloxUsername,
            roblox_display_name: robloxDisplayName || robloxUsername,
            last_seen_at: new Date().toISOString(),
            last_license_id: row.license_id,
            last_place_id: Number.isSafeInteger(Number(body.place_id)) && Number(body.place_id) > 0 ? Number(body.place_id) : null,
            last_game_id: String(body.game_id ?? "").slice(0, 128) || null
          }, { onConflict: "roblox_user_id" });
          if (historyError) throw historyError;
        }
      }

      await db.from("license_events").insert({
        license_id: row.license_id,
        event_type: "verify_success",
        detail: { device_bound: true },
      });
      return json({
        valid: true,
        plan: license.plan ?? "premium",
        status: row.license_status,
        expires_at: row.expires_at
      }, 200, origin);
    }

    // Discord bot redemption: authenticated with the Supabase service-role secret.
    // Hashing happens here, using the same KEY_HASH_SECRET as key generation.
    if (action === "discord_redeem") {
      if (!(await discordBotAuthorized(req))) {
        return json({ success: false, code: "BOT_UNAUTHORIZED", error: "Unauthorized" }, 401, origin);
      }

      const licenseKey = String(body.key ?? "").trim().toUpperCase();
      const discordId = String(body.discord_id ?? "").trim();

      if (!/^PRYVEX-[A-Z0-9-]{12,64}$/.test(licenseKey)) {
        return json({ success: false, code: "KEY_FORMAT", error: "Invalid license key format" }, 400, origin);
      }
      if (!/^\d{17,20}$/.test(discordId)) {
        return json({ success: false, code: "DISCORD_ID_INVALID", error: "Invalid Discord user ID" }, 400, origin);
      }

      const keyHash = await hmacHex(KEY_HASH_SECRET, licenseKey);
      const { data: license, error: lookupError } = await db.from("license_keys")
        .select("id,status,expires_at,duration_hours,discord_id_label")
        .eq("key_hash", keyHash)
        .maybeSingle();
      if (lookupError) throw lookupError;

      if (!license) {
        return json({ success: false, code: "KEY_INVALID", error: "ไม่พบ License Key นี้" }, 404, origin);
      }
      if (license.status !== "active") {
        return json({ success: false, code: "KEY_INACTIVE", error: "คีย์ถูกปิดใช้งานหรือถูกแบนแล้ว" }, 403, origin);
      }
      if (license.expires_at && new Date(license.expires_at).getTime() <= Date.now()) {
        return json({ success: false, code: "KEY_EXPIRED", error: "คีย์หมดอายุแล้ว" }, 403, origin);
      }
      if (license.discord_id_label && license.discord_id_label !== discordId) {
        return json({ success: false, code: "KEY_BOUND", error: "คีย์นี้ถูกผูกกับ Discord บัญชีอื่นแล้ว" }, 409, origin);
      }

      // Start the expiry clock on the first successful redemption only.
      // Re-redeeming an already linked key never extends its expiry.
      const activatedAt = new Date();
      const expiresAt = license.expires_at
        ? license.expires_at
        : (license.duration_hours ? new Date(activatedAt.getTime() + Number(license.duration_hours) * 60 * 60 * 1000).toISOString() : null);
      const { data: linked, error: linkError } = await db.from("license_keys")
        .update({ discord_id_label: discordId, expires_at: expiresAt, updated_at: activatedAt.toISOString() })
        .eq("id", license.id)
        .or(`discord_id_label.is.null,discord_id_label.eq.${discordId}`)
        .select("id")
        .maybeSingle();
      if (linkError) throw linkError;
      if (!linked) {
        return json({ success: false, code: "KEY_BOUND", error: "คีย์นี้ถูกผูกกับ Discord บัญชีอื่นแล้ว" }, 409, origin);
      }

      await db.from("license_events").insert({
        license_id: license.id,
        event_type: "discord_redeem",
        detail: { discord_user_id: discordId }
      });

      return json({ success: true, code: "REDEEMED" }, 200, origin);
    }

    // Discord bot: return a license key only to the Discord account bound to it.
    if (action === "discord_get_script") {
      if (!(await discordBotAuthorized(req))) {
        return json({ success: false, code: "BOT_UNAUTHORIZED" }, 401, origin);
      }
    const licenseId = String(body.license_id ?? "");
      const discordId = String(body.discord_id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(licenseId) || !/^\d{17,20}$/.test(discordId)) {
        return json({ success: false, code: "REQUEST_INVALID" }, 400, origin);
      }
      const { data: license, error } = await db.from("license_keys")
        .select("id,status,expires_at,key_encrypted,discord_id_label")
        .eq("id", licenseId).eq("discord_id_label", discordId).maybeSingle();
      if (error) throw error;
      if (!license || license.status !== "active") {
        return json({ success: false, code: "LICENSE_UNAVAILABLE" }, 403, origin);
      }
      if (license.expires_at && new Date(license.expires_at).getTime() <= Date.now()) {
        return json({ success: false, code: "KEY_EXPIRED" }, 403, origin);
      }
      const key = await decryptLicenseKey(String(license.key_encrypted ?? ""));
      return json({ success: true, key }, 200, origin);
    }


    if (action === "discord_wallet_balance") {
      if (!(await discordBotAuthorized(req))) return json({ success: false, code: "BOT_UNAUTHORIZED" }, 401, origin);
      const discordId = String(body.discord_id ?? "").trim();
      if (!/^\d{17,20}$/.test(discordId)) return json({ success: false, code: "DISCORD_ID_INVALID" }, 400, origin);
      const { data, error } = await db.from("store_wallets").select("balance").eq("discord_id", discordId).maybeSingle();
      if (error) throw error;
      return json({ success: true, balance: Number(data?.balance ?? 0) }, 200, origin);
    }

    if (action === "discord_wallet_credit") {
      if (!(await discordBotAuthorized(req))) return json({ success: false, code: "BOT_UNAUTHORIZED" }, 401, origin);
      const discordId = String(body.discord_id ?? "").trim();
      const amount = Number(body.amount ?? 0);
      const reference = String(body.reference ?? "");
      if (!/^\d{17,20}$/.test(discordId) || !Number.isFinite(amount) || amount <= 0 || amount > 100000 || !/^TRUEMONEY-[a-f0-9-]{36}$/i.test(reference)) {
        return json({ success: false, code: "REQUEST_INVALID" }, 400, origin);
      }
      const { data, error } = await db.rpc("credit_store_wallet", {
        p_discord_id: discordId, p_amount: amount, p_reference: reference,
        p_description: "TrueMoney top-up via Discord",
        p_metadata: { source: "discord_worker", claim_reference: reference }
      });
      if (error) throw error;
      return json(data, 200, origin);
    }

    if (action === "discord_purchase_license") {
      if (!(await discordBotAuthorized(req))) return json({ success: false, code: "BOT_UNAUTHORIZED" }, 401, origin);
      const discordId = String(body.discord_id ?? "").trim();
      if (!/^\d{17,20}$/.test(discordId)) return json({ success: false, code: "DISCORD_ID_INVALID" }, 400, origin);
      const key = randomKey();
      const keyHash = await hmacHex(KEY_HASH_SECRET, key);
      const keyPrefix = key.slice(0, 16);
      const encrypted = await encryptLicenseKey(key);
      const { data, error } = await db.rpc("purchase_license_with_wallet", {
        p_discord_id: discordId, p_key_hash: keyHash,
        p_key_prefix: keyPrefix, p_key_encrypted: encrypted
      });
      if (error) throw error;
      if (!data?.success) return json(data, 200, origin);
      return json({ ...data, key }, 200, origin);
    }

    if (action === "discord_list_licenses") {
      if (!(await discordBotAuthorized(req))) return json({ success: false, code: "BOT_UNAUTHORIZED" }, 401, origin);
      const discordId = String(body.discord_id ?? "").trim();
      if (!/^\d{17,20}$/.test(discordId)) return json({ success: false, code: "DISCORD_ID_INVALID" }, 400, origin);
      const { data, error } = await db.from("license_keys")
        .select("id,key_prefix,status,expires_at,bound_device_hash,created_at,discord_id_label")
        .eq("discord_id_label", discordId).order("created_at", { ascending: false }).limit(25);
      if (error) throw error;
      return json({ success: true, licenses: data ?? [] }, 200, origin);
    }

    if (action === "discord_reset_hwid") {
      if (!(await discordBotAuthorized(req))) return json({ success: false, code: "BOT_UNAUTHORIZED" }, 401, origin);
      const discordId = String(body.discord_id ?? "").trim();
      const licenseId = String(body.license_id ?? "");
      const isAdmin = ADMIN_DISCORD_IDS.includes(discordId);
      if (!/^\d{17,20}$/.test(discordId) || !/^[0-9a-f-]{36}$/i.test(licenseId)) {
        return json({ success: false, code: "REQUEST_INVALID" }, 400, origin);
      }
      const { data, error } = await db.rpc("discord_reset_hwid", {
        p_license_id: licenseId, p_discord_id: discordId, p_is_admin: isAdmin
      });
      if (error) throw error;
      return json(data, 200, origin);
    }

    // All actions below require an authenticated Discord admin.
    const adminUser = await requireAdmin(req);

    if (action === "admin_wallet_credit") {
      const discordId = String(body.discord_id ?? "").trim();
      const amount = Number(body.amount ?? 0);
      const cents = Math.round(amount * 100);
      if (!/^\d{17,20}$/.test(discordId)) {
        return json({ error: "Enter a valid 17 to 20 digit Discord user ID" }, 400, origin);
      }
      if (!Number.isFinite(amount) || amount <= 0 || amount > 100000 || Math.abs(cents - amount * 100) > 1e-7) {
        return json({ error: "Amount must be between 0.01 and 100000.00 THB with up to 2 decimal places" }, 400, origin);
      }
      const identity = (adminUser.identities ?? []).find((item: any) => item.provider === "discord") as any;
      const actorDiscordId = String(identity?.identity_data?.sub ?? identity?.identity_data?.provider_id ?? identity?.identity_id ?? "");
      if (!/^\d{17,20}$/.test(actorDiscordId)) return json({ error: "Admin identity could not be verified" }, 403, origin);
      const reference = "ADMIN-CREDIT-" + crypto.randomUUID();
      const { data, error } = await db.rpc("admin_adjust_store_wallet", {
        p_discord_id: discordId,
        p_amount: cents / 100,
        p_reference: reference,
        p_description: "Manual wallet credit from Pryvex Admin Panel",
        p_metadata: { source: "admin_panel", actor_discord_id: actorDiscordId, reference }
      });
      if (error) throw error;
      return json({ ...data, reference }, 200, origin);
    }

    if (action === "list_users") {
      const { data: rows, error } = await db.from("license_keys")
        .select("id,key_prefix,status,expires_at,bound_device_hash,discord_id_label,created_at,last_verified_at")
        .not("discord_id_label", "is", null)
        .order("created_at", { ascending: false }).limit(2000);
      if (error) throw error;
      const grouped = new Map<string, any>();
      for (const row of rows ?? []) {
        const discordId = String(row.discord_id_label);
        if (!grouped.has(discordId)) grouped.set(discordId, { discord_id: discordId, discord_name: null, keys: [] });
        grouped.get(discordId).keys.push({
          id: row.id, key_prefix: row.key_prefix, status: row.status,
          expires_at: row.expires_at, device_bound: Boolean(row.bound_device_hash),
          created_at: row.created_at, last_verified_at: row.last_verified_at
        });
      }
      return json({ users: [...grouped.values()] }, 200, origin);
    }

    if (action === "ban_user_keys") {
      const discordId = String(body.discord_id ?? "");
      if (!/^\d{17,20}$/.test(discordId)) return json({ error: "Invalid Discord user ID" }, 400, origin);
      const { data: ownedKeys, error: lookupError } = await db.from("license_keys")
        .select("id").eq("discord_id_label", discordId);
      if (lookupError) throw lookupError;
      const ids = (ownedKeys ?? []).map((item: any) => item.id);
      if (ids.length) {
        const { error: banError } = await db.from("license_keys")
          .update({ status: "banned", updated_at: new Date().toISOString() }).in("id", ids);
        if (banError) throw banError;
        const { error: auditError } = await db.from("license_events").insert(ids.map((id: string) => ({
          license_id: id, event_type: "discord_member_banned",
          detail: { discord_user_id: discordId, reason: String(body.reason ?? "Banned by administrator").slice(0, 300) }
        })));
        if (auditError) throw auditError;
      }
      return json({ success: true, banned_keys: ids.length }, 200, origin);
    }


    if (action === "generate") {
      const requestedCount = Number(body.count ?? 1);
      if (!Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 100) {
        return json({ error: "Quantity must be an integer from 1 to 100" }, 400, origin);
      }
      const count = requestedCount;
      // Duration starts only on the first successful Redeem, never when the key is generated.
      const requestedDurationDays = body.duration_days === null || body.duration_days === undefined || body.duration_days === ""
        ? null : Number(body.duration_days);
      if (requestedDurationDays !== null && (!Number.isInteger(requestedDurationDays) || requestedDurationDays < 1 || requestedDurationDays > 3650)) {
        return json({ error: "Duration must be a whole number of days from 1 to 3650" }, 400, origin);
      }
      const durationHours = requestedDurationDays === null ? null : requestedDurationDays * 24;
      const generated: string[] = [];

      for (let i = 0; i < count; i++) {
        const key = randomKey();
        const keyHash = await hmacHex(KEY_HASH_SECRET, key);
        const prefix = key.slice(0, 16);
        const { error } = await db.from("license_keys").insert({
          key_hash: keyHash, key_prefix: prefix, key_encrypted: await encryptLicenseKey(key), expires_at: null, duration_hours: durationHours,
        });
        if (error) throw error;
        generated.push(key);
      }
      return json({ keys: generated }, 200, origin);
    }

    if (action === "list_sessions") {
      const cutoff = new Date(Date.now() - 60_000).toISOString();
      const { data: sessions, error: sessionsError } = await db
        .from("license_active_sessions")
        .select("session_id,license_id,roblox_user_id,roblox_username,roblox_display_name,place_id,game_id,last_seen_at")
        .gte("last_seen_at", cutoff)
        .order("last_seen_at", { ascending: false })
        .limit(500);
      if (sessionsError) throw sessionsError;

      const licenseIds = [...new Set((sessions ?? []).map((s: any) => s.license_id))];
      let licensesById: Record<string, any> = {};
      if (licenseIds.length) {
        const { data: licenses, error: licenseError } = await db
          .from("license_keys").select("id,key_prefix,status").in("id", licenseIds);
        if (licenseError) throw licenseError;
        licensesById = Object.fromEntries((licenses ?? []).map((item: any) => [item.id, item]));
      }

      return json({
        sessions: (sessions ?? []).map((item: any) => ({
          ...item,
          license: licensesById[item.license_id] ?? null
        }))
      }, 200, origin);
    }

    if (action === "list_player_history") {
      const cutoff = new Date(Date.now() - 60_000).toISOString();
      const { data: history, error: historyError } = await db
        .from("license_player_history")
        .select("roblox_user_id,roblox_username,roblox_display_name,first_seen_at,last_seen_at,last_license_id,last_place_id,last_game_id")
        .order("last_seen_at", { ascending: false })
        .limit(1000);
      if (historyError) throw historyError;

      const { data: onlineSessions, error: onlineSessionsError } = await db.from("license_active_sessions")
        .select("roblox_user_id").gte("last_seen_at", cutoff);
      if (onlineSessionsError) throw onlineSessionsError;
      const onlineIds = new Set((onlineSessions ?? [])
        .map((item: any) => Number(item.roblox_user_id)));
      const licenseIds = [...new Set((history ?? []).map((item: any) => item.last_license_id).filter(Boolean))];
      let licensesById: Record<string, any> = {};
      if (licenseIds.length) {
        const { data: licenses, error: licenseError } = await db
          .from("license_keys").select("id,key_prefix,status").in("id", licenseIds);
        if (licenseError) throw licenseError;
        licensesById = Object.fromEntries((licenses ?? []).map((item: any) => [item.id, item]));
      }
      return json({
        players: (history ?? []).map((item: any) => ({
          ...item,
          online: onlineIds.has(Number(item.roblox_user_id)),
          license: licensesById[item.last_license_id] ?? null
        }))
      }, 200, origin);
    }

    if (action === "list") {
      const { data, error } = await db.from("license_keys")
        .select("id,key_prefix,key_encrypted,status,expires_at,bound_device_hash,discord_id_label,created_at,last_verified_at")
        .order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      const licenses = await Promise.all((data ?? []).map(async (license: any) => {
        const { key_encrypted, ...safeLicense } = license;
        let key: string | null = null;
        if (key_encrypted) {
          try {
            key = await decryptLicenseKey(key_encrypted);
          } catch (decryptError) {
            // Keep inventory usable if one legacy/corrupt encrypted key cannot be opened.
            console.error("Could not decrypt a stored license key:", license.id, decryptError);
          }
        }
        return { ...safeLicense, key };
      }));
      return json({ licenses }, 200, origin);
    }

    if (action === "delete_many") {
    const deleteAll = body.all === true;
    const requestedIds = Array.isArray(body.ids) ? [...new Set(body.ids.map((id: unknown) => String(id)))] : [];
    if (!deleteAll && (!requestedIds.length || requestedIds.length > 500 ||
      requestedIds.some((id: string) => !/^[0-9a-f-]{36}$/i.test(id)))) {
      return json({ error: "Select between 1 and 500 valid license keys, or confirm delete all" }, 400, origin);
    }

    let deletedCount = 0;
    if (deleteAll) {
      // Keep selecting the first page because each successful batch is removed.
      while (true) {
        const { data: batch, error: listError } = await db.from("license_keys")
          .select("id,key_hash,key_prefix").order("created_at", { ascending: true }).limit(500);
        if (listError) throw listError;
        if (!batch?.length) break;
        const { error: revokeError } = await db.from("license_key_revocations")
          .upsert(batch.map((row: any) => ({ key_hash: row.key_hash, key_prefix: row.key_prefix })), { onConflict: "key_hash" });
        if (revokeError) throw revokeError;
        const { error: deleteError } = await db.from("license_keys")
          .delete().in("id", batch.map((row: any) => row.id));
        if (deleteError) throw deleteError;
        deletedCount += batch.length;
      }
    } else {
      const { data: batch, error: listError } = await db.from("license_keys")
        .select("id,key_hash,key_prefix").in("id", requestedIds);
      if (listError) throw listError;
      if (batch?.length) {
        const { error: revokeError } = await db.from("license_key_revocations")
          .upsert(batch.map((row: any) => ({ key_hash: row.key_hash, key_prefix: row.key_prefix })), { onConflict: "key_hash" });
        if (revokeError) throw revokeError;
        const { error: deleteError } = await db.from("license_keys")
          .delete().in("id", batch.map((row: any) => row.id));
        if (deleteError) throw deleteError;
        deletedCount = batch.length;
      }
    }
    return json({ success: true, deleted_count: deletedCount }, 200, origin);
    }

    const licenseId = String(body.license_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(licenseId)) {
      return json({ error: "Invalid license ID" }, 400, origin);
    }

    if (action === "reset_hwid") {
      const { error } = await db.from("license_keys")
        .update({ bound_device_hash: null, updated_at: new Date().toISOString() })
        .eq("id", licenseId);
      if (error) throw error;
      await db.from("license_events").insert({ license_id: licenseId, event_type: "admin_reset_device" });
      return json({ success: true }, 200, origin);
    }

    if (action === "set_status") {
      const status = String(body.status ?? "");
      if (!["active", "disabled", "banned"].includes(status)) {
        return json({ error: "Invalid status" }, 400, origin);
      }
      const { error } = await db.from("license_keys")
        .update({ status, updated_at: new Date().toISOString() }).eq("id", licenseId);
      if (error) throw error;
      return json({ success: true }, 200, origin);
    }

    if (action === "delete") {
      const { data: existing, error: findError } = await db.from("license_keys")
        .select("key_hash,key_prefix").eq("id", licenseId).maybeSingle();
      if (findError) throw findError;
      if (existing) {
        const { error: revokeError } = await db.from("license_key_revocations")
          .upsert({ key_hash: existing.key_hash, key_prefix: existing.key_prefix }, { onConflict: "key_hash" });
        if (revokeError) throw revokeError;
      }
      const { error } = await db.from("license_keys").delete().eq("id", licenseId);
      if (error) throw error;
      return json({ success: true }, 200, origin);
    }

    return json({ error: "Unknown action" }, 400, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal error";
    const status = message.includes("Authentication") || message.includes("Invalid session") ? 401 :
      message.toLowerCase().includes("authorized") ? 403 : 500;
    return json({ error: status === 500 ? "Request failed" : message }, status, origin);
  }
});
