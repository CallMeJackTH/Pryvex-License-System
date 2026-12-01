// PRYVEX STORE — Cloudflare Worker
// Discord Interactions + Cloudflare D1 + TrueMoney Gift API

// ---------- Constants ----------

const BRAND_ACCENT = 0xa8b5ff;
const FOOTER_TEXT = "PRYVEX STORE • Secure Digital Service";
const STORE_CHANNEL_IDS = new Set(["1576559302464774315", "1478701584279011350"]);

function isAllowedStoreChannel(channelId) {
  return STORE_CHANNEL_IDS.has(String(channelId ?? ""));
}
const ADMINISTRATOR = 8n;

const DEFAULT_TRUEMONEY_API =
  "https://foryou.xworms.xyz/api.php";

const DISCORD_API = "https://discord.com/api/v10";

const VERIFY_TIMEOUT_MS = 60000;
const TRUEMONEY_USER_AGENT = "pryvex-discord-store/1.0";

// topups.credited:
// 0 = Reserved
// 1 = Successfully credited
// 2 = Temporary claim inside D1 batch
// 3 = Uncertain result; manual reconciliation required

// ---------- Helpers ----------

function userFacingError(error, fallback) {
  const detail = String(error?.message ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 160);
  return detail ? fallback + ": " + detail : fallback;
}

function logError(label, error) {
  console.error(label, {
    name: error?.name ?? "UnknownError",
    message: error?.message ?? "No error message",
    stack: error?.stack ?? null
  });
}

function hexToBytes(hex, expectedLength) {
  if (
    typeof hex !== "string" ||
    hex.length !== expectedLength * 2 ||
    !/^[0-9a-f]+$/i.test(hex)
  ) {
    throw new Error("Invalid hex length or format");
  }

  const bytes = new Uint8Array(expectedLength);

  for (let i = 0; i < expectedLength; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }

  return bytes;
}

function ephemeral(content) {
  return Response.json({
    type: 4,
    data: {
      content,
      flags: 64
    }
  });
}



const LICENSE_API_URL = "https://yfsmtoetvajschaeyagc.supabase.co/functions/v1/license-api";
const SCRIPT_GATE_URL = "https://yfsmtoetvajschaeyagc.supabase.co/functions/v1/script-gate";
const PROTECTED_LOADER_URL = "https://pryvex-loader.vercel.app/bootstrap";
const PRYVEX_HANDOFF_CODE = "d0a8d0d1430939343b423acd39064ce54cd63f5bfe6be7c9ef67876c382d9139";
const PRYVEX_SCRIPT_CODE = "/d/97bf1e18c761";
const PROTECTED_LOADER_SCRIPT_ID = "cb4ada6b-6448-4013-b388-eb3a613332e3";

async function callSupabaseFunction(env, functionName, payload) {
  if (!env.LICENSE_API_SECRET) throw new Error("LICENSE_API_SECRET is not configured");
  const response = await fetch(functionName === "script-gate" ? SCRIPT_GATE_URL : LICENSE_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + env.LICENSE_API_SECRET },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.code || ("Supabase API HTTP " + response.status));
  return data;
}

async function ensureSlashCommands(env) {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_APP_ID || !env.DISCORD_GUILD_ID) return;
  const endpoint = DISCORD_API + "/applications/" + env.DISCORD_APP_ID + "/guilds/" + env.DISCORD_GUILD_ID + "/commands";
  const headers = { "Authorization": "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const listResponse = await fetch(endpoint, { headers });
  if (!listResponse.ok) throw new Error("Discord command list failed: " + listResponse.status);
  const current = await listResponse.json();
  if (!Array.isArray(current)) throw new Error("Discord returned an invalid command list");
  const commands = current
    .map(({ id, application_id, guild_id, version, ...command }) => command)
    .filter(command => command.name !== "licence");
  let changed = commands.length !== current.length;
  for (const command of [
    { name: "store", description: "Open Pryvex Store panel", type: 1 },
    { name: "setup", description: "Create the permanent Pryvex License panel", type: 1, default_member_permissions: "8" }
  ]) {
    if (!commands.some(existing => existing.name === command.name && existing.type === 1)) {
      commands.push(command);
      changed = true;
    }
  }
  if (!changed) return;
  const update = await fetch(endpoint, { method: "PUT", headers, body: JSON.stringify(commands) });
  if (!update.ok) throw new Error("Discord command registration failed: " + update.status + " " + (await update.text()).slice(0, 300));
}

function getModalValue(interaction, customId) {
  for (const row of interaction.data?.components ?? []) {
    for (const component of row.components ?? []) {
      if (component.custom_id === customId) return String(component.value ?? "").trim();
    }
  }
  return "";
}

// Only usable licenses are shown in Discord. Revoked, deleted, disabled,
 // expired, and otherwise inactive licenses are deliberately omitted.
function getVisibleLicenses(licenses) {
  const now = Date.now();
  return (Array.isArray(licenses) ? licenses : []).filter(license => {
    if (String(license.status || "").toLowerCase() !== "active") return false;
    if (!license.expires_at) return true;
    const expiry = new Date(license.expires_at).getTime();
    return Number.isFinite(expiry) && expiry > now;
  });
}

function persistentLicensePanel() {
  return {
    embeds: [{
      title: "✦ PRYVEX LICENSE",
      description: [
        "Manage your personal Pryvex licenses.",
        "",
        "• **Redeem Key** — Link a license key to your Discord account.",
        "• **Get Script** — Get the loader for an active license.",
        "• **Reset HWID** — Reset the device bound to your license.",
        "",
        "Choose an action below. Results are only visible to you."
      ].join("\n"),
      color: BRAND_ACCENT,
      image: { url: "https://i.ibb.co/hFQ3R7HV/PRYVEX-LICENCE-16x9.gif" },
      footer: { text: FOOTER_TEXT }
    }],
    components: [{
      type: 1,
      components: [
        { type: 2, style: 1, label: "Redeem Key", custom_id: "pryvex_licence_redeem" },
        { type: 2, style: 3, label: "Get Script", custom_id: "pryvex_licence_getscript" },
        { type: 2, style: 4, label: "Reset HWID", custom_id: "pryvex_licence_resethwid" }
      ]
    }]
  };
}

function licensePanelResponse(licenses) {
  const visible = getVisibleLicenses(licenses);
  const description = visible.length
    ? visible.slice(0, 10).map((license, index) => {
        const expiry = license.expires_at
          ? new Date(license.expires_at).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" })
          : "No expiry";
        return "**" + (index + 1) + ".** `" + (license.key_prefix || "PRYVEX-********") +
          "` · **ACTIVE** · " + expiry;
      }).join("\n")
    : "You do not have an active license. Select **Redeem Key** to link one.";

  return {
    type: 4,
    data: {
      embeds: [{
        title: "✦ PRYVEX LICENSE",
        description: description + "\n\n**Active licenses:** " + visible.length,
        color: BRAND_ACCENT,
        footer: { text: FOOTER_TEXT }
      }],
      components: [{
        type: 1,
        components: [
          { type: 2, style: 1, label: "Redeem Key", custom_id: "pryvex_licence_redeem" },
          { type: 2, style: 2, label: "Get Script", custom_id: "pryvex_licence_getscript" },
          { type: 2, style: 2, label: "Reset HWID", custom_id: "pryvex_licence_resethwid" }
        ]
      }]
    }
  };
}

async function handleLicensePanel(interaction, env) {
  const userId = getUserId(interaction);
  const result = await callSupabaseFunction(env, "license-api", { action: "discord_list_licenses", discord_id: userId });
  return Response.json(licensePanelResponse(result.licenses ?? []));
}

async function processLicenseAction(interaction, env, action) {
  const userId = getUserId(interaction);
  if (action === "redeem") {
    const key = getModalValue(interaction, "license_key").toUpperCase();
    const result = await callSupabaseFunction(env, "license-api", { action: "discord_redeem", key, discord_id: userId });
    await editOriginalResponse(interaction, result.success
      ? "License redeemed successfully. Your license is now linked to this Discord account."
      : "License redemption failed: " + (result.error || result.code || "Unknown error"));
    return;
  }
  if (action === "purchase") {
    const result = await callSupabaseFunction(env, "license-api", { action: "discord_purchase_license", discord_id: userId });
    if (!result.success) {
      await editOriginalResponse(interaction, result.code === "INSUFFICIENT_BALANCE"
        ? "Insufficient balance. You need 50.00 THB. Current balance: " + formatBaht(Math.round(Number(result.balance || 0) * 100))
        : "License purchase failed. Please try again later.");
      return;
    }
    const purchaseReceipt = [
      "✅ **Pryvex Permanent License purchased successfully**", "Duration: **Permanent — no expiry**", "Price: **50.00 THB**",
      "Remaining balance: **" + formatBaht(Math.round(Number(result.balance || 0) * 100)) + "**",
      "", "License Key:", "```" + result.key + "```",
      "This key is already linked to your Discord account. Use **Get Script** in the PRYVEX LICENSE panel."
    ].join("\n");
    try {
      await sendEphemeralFollowup(interaction, purchaseReceipt);
      await deleteOriginalResponse(interaction);
    } catch (responseError) {
      logError("Purchase receipt or confirmation cleanup error:", responseError);
      await editOriginalResponse(interaction, purchaseReceipt);
    }
    return;
  }
  if (action === "getscript") {
    const licenseId = interaction.data?.values?.[0];
    const keyResult = await callSupabaseFunction(env, "license-api", {
      action: "discord_get_script", license_id: licenseId, discord_id: userId
    });
    if (!keyResult?.success || !keyResult.key) {
      throw new Error(keyResult?.error || keyResult?.code || "License key is unavailable");
    }
    const lua = [
      'getgenv().Key = "' + keyResult.key + '"',
      'getgenv().PryvexHandoffCode = "' + PRYVEX_HANDOFF_CODE + '"',
      'getgenv().Code = "' + PRYVEX_SCRIPT_CODE + '"',
      "",
      'loadstring(game:HttpGet("' + PROTECTED_LOADER_URL + '"))()'
    ].join("\n");
    await editOriginalResponse(interaction, [
      "Your Pryvex Loader is ready. Copy the Lua code below:",
      "```lua", lua, "```"
    ].join("\n"));
    return;
  }
  if (action === "resethwid") {
    const licenseId = interaction.data?.values?.[0];
    const result = await callSupabaseFunction(env, "license-api", {
      action: "discord_reset_hwid", license_id: licenseId, discord_id: userId
    });
    if (result.success) {
      await editOriginalResponse(interaction, "HWID reset successfully. Your next script launch will bind the new device.");
    } else if (result.code === "COOLDOWN") {
      const next = new Date(result.next_reset_at).toLocaleString("en-US", { timeZone: "Asia/Bangkok" });
      await editOriginalResponse(interaction, "You can reset HWID again after: **" + next + " (Thailand time)**.");
    } else {
      await editOriginalResponse(interaction, "HWID reset failed: " + (result.code || "Unknown error"));
    }
  }
}

async function showLicenseSelection(interaction, env, action) {
  const userId = getUserId(interaction);
  const result = await callSupabaseFunction(env, "license-api", { action: "discord_list_licenses", discord_id: userId });
  const active = getVisibleLicenses(result.licenses ?? []);
  if (!active.length) {
    await editOriginalResponse(interaction, "No active license was found. Please redeem a key or purchase a license in /store.");
    return;
  }
  const customId = action === "getscript" ? "pryvex_licence_script_select" : "pryvex_licence_reset_select";
  await editOriginalResponse(interaction, {
    content: "Select the license you want to " + (action === "getscript" ? "get a script for" : "reset the HWID for") + ".",
    components: [{
      type: 1,
      components: [{
        type: 3, custom_id: customId, placeholder: "Select a license",
        options: active.slice(0, 25).map((license, index) => ({
          label: String(license.key_prefix || "License " + (index + 1)).slice(0, 100),
          description: "Status: " + String(license.status).toUpperCase(), value: license.id
        }))
      }]
    }]
  });
}

function isAdministrator(interaction) {
  try {
    const permissions = interaction.member?.permissions;

    if (
      typeof permissions !== "string" ||
      !/^\d+$/.test(permissions)
    ) {
      return false;
    }

    return (
      (BigInt(permissions) & ADMINISTRATOR) === ADMINISTRATOR
    );
  } catch {
    return false;
  }
}

function getUserId(interaction) {
  return (
    interaction.member?.user?.id ??
    interaction.user?.id ??
    null
  );
}

function formatBaht(satang) {
  if (!Number.isSafeInteger(satang) || satang < 0) {
    throw new Error("Invalid balance");
  }

  const baht = Math.floor(satang / 100);
  const remainder = String(satang % 100).padStart(2, "0");

  const formatted = String(baht).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ","
  );

  return `${formatted}.${remainder} THB`;
}

function bannerUrl(env) {
  // Keep the previously supplied Pryvex Store GIF as the default artwork.
  // STORE_BANNER_GIF can still override it without requiring a code change.
  const configured = env.STORE_BANNER_GIF ||
    "https://i.ibb.co/hFQ3R7HV/PRYVEX-LICENCE-16x9.gif";

  try {
    const url = new URL(configured);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function topupEmoji() {
  return { name: "💰" };
}

// ---------- Storefront ----------

function buildStorePanel(env) {
  const embed = {
    title: "✦ PRYVEX STORE",
    description: [
      "ร้านบริการดิจิทัลแบบพรีเมียม ใช้งานง่าย และเป็นระบบอัตโนมัติ",
      "",
      "**💰 เติมเงิน TrueMoney** — เติมเงินผ่านซองอั่งเปา",
      "**👛 เช็กยอดเงิน** — ตรวจสอบยอดคงเหลือของคุณ",
      "",
      "เลือกเมนูด้านล่างเพื่อเริ่มต้นใช้งาน"
    ].join("\n"),
    color: BRAND_ACCENT,
    footer: { text: FOOTER_TEXT }
  };

  const banner = bannerUrl(env);

  if (banner) {
    embed.image = { url: banner };
  }

  return {
    embeds: [embed],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: "เติมเงิน TrueMoney",
            emoji: topupEmoji(),
            custom_id: "pryvex_topup"
          },
          {
            type: 2,
            style: 2,
            label: "เช็กยอดเงิน",
            emoji: { name: "👛" },
            custom_id: "pryvex_balance"
          },
          {
            type: 2,
            style: 3,
            label: "Permanent License — 50 THB",
            emoji: { name: "🔑" },
            custom_id: "pryvex_buy_license"
          }
        ]
      }
    ]
  };
}

// ---------- Top-up Modal ----------

function handleTopup() {
  return Response.json({
    type: 9,
    data: {
      custom_id: "pryvex_topup_modal",
      title: "เติมเงิน TrueMoney",
      components: [
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: "gift_link",
              label: "ลิงก์ซองอั่งเปา",
              style: 1,
              min_length: 20,
              max_length: 500,
              placeholder:
                "https://gift.truemoney.com/campaign/?v=...",
              required: true
            }
          ]
        }
      ]
    }
  });
}

// ---------- Gift Link ----------

function extractVoucher(value) {
  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "gift.truemoney.com" ||
      url.pathname !== "/campaign/" ||
      url.username ||
      url.password
    ) {
      return null;
    }

    const code = url.searchParams.get("v");

    return code && /^[A-Za-z0-9]{10,64}$/.test(code)
      ? code
      : null;
  } catch {
    return null;
  }
}

async function hashVoucher(code) {
  const bytes = new TextEncoder().encode(
    `truemoney-gift:${code}`
  );

  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

function createClaimToken() {
  return crypto.randomUUID();
}

function readModalValue(interaction, customId) {
  const rows = interaction.data?.components ?? [];

  for (const row of rows) {
    for (const component of row.components ?? []) {
      if (component.custom_id === customId) {
        return typeof component.value === "string"
          ? component.value.trim()
          : "";
      }
    }
  }

  return "";
}

// ---------- Discord Webhook ----------

async function sendEphemeralFollowup(interaction, content) {
  const response = await fetch(
    `${DISCORD_API}/webhooks/${interaction.application_id}/${interaction.token}?wait=true`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(typeof content === "string" ? { content } : content),
        flags: 64,
        allowed_mentions: { parse: [] }
      })
    }
  );
  if (!response.ok) throw new Error(`Discord follow-up error: ${response.status}`);
}

async function deleteOriginalResponse(interaction) {
  const response = await fetch(
    `${DISCORD_API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`,
    { method: "DELETE" }
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Discord original response deletion error: ${response.status}`);
  }
}

async function editOriginalResponse(interaction, content) {
  const applicationId = interaction.application_id;
  const token = interaction.token;

  if (!applicationId || !token) {
    throw new Error("Missing Discord interaction credentials");
  }

  const response = await fetch(
    `${DISCORD_API}/webhooks/${applicationId}/${token}/messages/@original`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        ...(typeof content === "string" ? { content } : content),
        allowed_mentions: { parse: [] }
      })
    }
  );

  if (!response.ok) {
    throw new Error(`Discord webhook error: ${response.status}`);
  }
}

// ---------- Balance ----------

async function handleBalance(interaction, env) {
  const userId = getUserId(interaction);
  if (!userId) return ephemeral("ไม่สามารถระบุผู้ใช้ได้");
  try {
    const result = await callSupabaseFunction(env, "license-api", { action: "discord_wallet_balance", discord_id: userId });
    const satang = Math.round(Number(result.balance ?? 0) * 100);
    return ephemeral("👛 ยอดเงินคงเหลือของคุณ: **" + formatBaht(satang) + "**");
  } catch (error) {
    logError("Supabase balance error:", error);
    return ephemeral("ไม่สามารถตรวจสอบยอดเงินได้ในขณะนี้ กรุณาลองใหม่ภายหลัง");
  }
}

// ---------- Amount Parsing ----------

function parseAmountSatang(raw) {
  const amount = Number(String(raw ?? "").replace(/,/g, ""));

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Invalid amount returned by payment API");
  }

  const satang = Math.round(amount * 100);

  if (!Number.isSafeInteger(satang)) {
    throw new Error("Invalid amount returned by payment API");
  }

  return satang;
}

// ---------- TrueMoney Verification ----------

async function verifyTrueMoneyGift(voucher, env) {
  const phone = env.TRUEMONEY_PHONE;

  if (
    typeof phone !== "string" ||
    !/^0\d{9}$/.test(phone)
  ) {
    throw new Error("Invalid TRUEMONEY_PHONE configuration");
  }

  const apiBase = env.TRUEMONEY_API || DEFAULT_TRUEMONEY_API;
  const url = new URL(apiBase);

  if (
    url.protocol !== "https:" ||
    url.hostname !== "foryou.xworms.xyz" ||
    url.username ||
    url.password
  ) {
    throw new Error("Invalid TrueMoney API endpoint");
  }

  const giftLink =
    `https://gift.truemoney.com/campaign/?v=${encodeURIComponent(voucher)}`;

  url.searchParams.set("phone", phone);
  url.searchParams.set("giftLink", giftLink);

  let response;

  // Send an identifying User-Agent.
  // T1/T2 testing showed that requests without User-Agent
  // received 403, while requests with User-Agent received 200.
  try {
    response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        "Accept": "application/json",
        "User-Agent": TRUEMONEY_USER_AGENT
      },
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS)
    });
  } catch (error) {
    logError("[TRUEMONEY_FETCH_ERROR]", error);
    throw error;
  }

  console.log("[TRUEMONEY_RESPONSE]", {
    status: response.status,
    ok: response.ok,
    contentType: response.headers.get("content-type"),
    server: response.headers.get("server"),
    cfRay: response.headers.get("cf-ray"),
    cfMitigated: response.headers.get("cf-mitigated")
  });

  if (!response.ok) {
    throw new Error(`TrueMoney API HTTP ${response.status}`);
  }

  // Read response body.
  let responseText;

  try {
    responseText = await response.text();
  } catch (error) {
    logError("[TRUEMONEY_BODY_ERROR]", error);
    throw error;
  }

  // Parse JSON.
  let data;

  try {
    data = JSON.parse(responseText);
  } catch (error) {
    logError("[TRUEMONEY_JSON_ERROR]", error);

    throw new Error("Invalid TrueMoney API JSON");
  }

  if (data?.success !== true) {
    console.error("[TRUEMONEY_REJECTED]", {
      message:
        typeof data?.message === "string"
          ? data.message.slice(0, 200)
          : "No provider message"
    });

    return {
      success: false,
      message:
        typeof data?.message === "string"
          ? data.message.slice(0, 200)
          : "ผู้ให้บริการไม่ยืนยันการเติมเงิน"
    };
  }

  const amountSatang = parseAmountSatang(data.amount);

  if (
    typeof data.phone !== "string" ||
    data.phone !== phone
  ) {
    throw new Error("TrueMoney recipient phone mismatch");
  }

  if (env.MAX_TOPUP_THB !== undefined) {
    const max = Number(env.MAX_TOPUP_THB);

    if (
      Number.isFinite(max) &&
      max > 0 &&
      amountSatang > Math.round(max * 100)
    ) {
      throw new Error("Amount exceeds MAX_TOPUP_THB");
    }
  }

  return {
    success: true,
    amountSatang
  };
}

// ---------- Mark Uncertain Transaction ----------

async function markTopupUnknown(env, claimToken) {
  await env.DB
    .prepare(`
      UPDATE topups
      SET credited = 3
      WHERE claim_token = ?
        AND credited IN (0, 2)
    `)
    .bind(claimToken)
    .run();
}

// ---------- Atomic Wallet Credit ----------

async function creditWallet(env, claimToken, amountSatang) {
  if (!Number.isSafeInteger(amountSatang) || amountSatang <= 0) throw new Error("Invalid amount for wallet credit");
  const row = await env.DB.prepare("SELECT user_id FROM topups WHERE claim_token = ?").bind(claimToken).first();
  if (!row?.user_id) throw new Error("Top-up claim was not found");
  await env.DB.prepare(
    "UPDATE topups SET amount_satang = ?, credited = 2 WHERE claim_token = ? AND credited IN (0, 2)"
  ).bind(amountSatang, claimToken).run();
  const reference = "TRUEMONEY-" + claimToken;
  const result = await callSupabaseFunction(env, "license-api", {
    action: "discord_wallet_credit", discord_id: String(row.user_id),
    amount: amountSatang / 100, reference
  });
  if (!result.success) throw new Error("Supabase wallet credit was not confirmed");
  try {
    await env.DB.prepare("UPDATE topups SET credited = 1 WHERE claim_token = ? AND credited = 2").bind(claimToken).run();
  } catch (error) {
    logError("D1 top-up final marker failed after Supabase credit:", error);
  }
}

// ---------- Existing Credit Check ----------

async function isAlreadyCredited(env, claimToken) {
  try {
    const row = await env.DB
      .prepare(`
        SELECT credited
        FROM topups
        WHERE claim_token = ?
      `)
      .bind(claimToken)
      .first();

    return Number(row?.credited) === 1;
  } catch {
    return false;
  }
}

// ---------- Process Top-up ----------

async function processTopup(interaction, env) {
  const userId = getUserId(interaction);

  if (!userId) {
    await editOriginalResponse(
      interaction,
      "❌ ไม่สามารถระบุบัญชีผู้ใช้ได้"
    );
    return;
  }

  const giftLink = readModalValue(interaction, "gift_link");
  const voucher = extractVoucher(giftLink);

  if (!voucher) {
    await editOriginalResponse(
      interaction,
      "❌ ลิงก์ซองไม่ถูกต้อง กรุณาใช้ลิงก์จาก gift.truemoney.com"
    );
    return;
  }

  if (!env.DB) {
    await editOriginalResponse(
      interaction,
      "❌ ระบบฐานข้อมูลยังไม่พร้อมใช้งาน"
    );
    return;
  }

  let giftHash;
  let claimToken;

  // Step 1: Reserve voucher.
  try {
    giftHash = await hashVoucher(voucher);
    claimToken = createClaimToken();

    const reservation = await env.DB
      .prepare(`
        INSERT INTO topups (
          user_id,
          gift_hash,
          amount_satang,
          credited,
          claim_token
        )
        VALUES (?, ?, 0, 0, ?)
        ON CONFLICT(gift_hash) DO NOTHING
      `)
      .bind(userId, giftHash, claimToken)
      .run();

    if (Number(reservation.meta?.changes ?? 0) !== 1) {
      await editOriginalResponse(
        interaction,
        "⚠️ ซองนี้เคยถูกส่งเข้าระบบแล้ว หรือกำลังรอตรวจสอบ ไม่สามารถเติมซ้ำได้"
      );
      return;
    }
  } catch (error) {
    logError("Top-up reservation error:", error);

    await editOriginalResponse(
      interaction,
      "❌ ไม่สามารถบันทึกคำขอเติมเงินได้ กรุณาลองใหม่ภายหลัง"
    );
    return;
  }

  // Step 2: Verify TrueMoney.
  let result;

  try {
    result = await verifyTrueMoneyGift(voucher, env);
  } catch (error) {
    logError("TrueMoney verification error:", error);

    try {
      await markTopupUnknown(env, claimToken);
    } catch (stateError) {
      logError("Unable to mark uncertain top-up:", stateError);
    }

    await editOriginalResponse(
      interaction,
      [
        "⏳ **ไม่สามารถยืนยันผลการเติมเงินได้**",
        "ระบบได้รับข้อผิดพลาดระหว่างตรวจสอบกับ TrueMoney",
        "รายการถูกพักไว้เพื่อป้องกันการเติมซ้ำ",
        "",
        "กรุณาติดต่อผู้ดูแลเพื่อตรวจสอบประวัติธุรกรรมก่อนดำเนินการต่อ"
      ].join("\n")
    );

    return;
  }

  // Do not automatically release an unsuccessful response.
  if (!result.success) {
    try {
      await markTopupUnknown(env, claimToken);
    } catch (error) {
      logError("Unable to mark rejected top-up:", error);
    }

    await editOriginalResponse(
      interaction,
      [
        "❌ **ผู้ให้บริการไม่ยืนยันการเติมเงิน**",
        `รายละเอียด: ${result.message}`,
        "",
        "รายการถูกพักไว้เพื่อป้องกันการเติมซ้ำ กรุณาติดต่อผู้ดูแลหากยอดเงินถูกหักแล้ว"
      ].join("\n")
    );

    return;
  }

  // Step 3: Atomic credit.
  try {
    await creditWallet(env, claimToken, result.amountSatang);
  } catch (error) {
    logError("Wallet credit error:", error);

    if (!(await isAlreadyCredited(env, claimToken))) {
      try {
        await markTopupUnknown(env, claimToken);
      } catch (stateError) {
        logError("Unable to mark wallet credit as uncertain:", stateError);
      }

      await editOriginalResponse(
        interaction,
        [
          "⚠️ **API ยืนยันการรับซองแล้ว แต่ระบบยังยืนยันการบันทึก Wallet ไม่ได้**",
          "รายการถูกพักไว้เพื่อป้องกันการเติมเงินซ้ำ",
          "",
          "กรุณาติดต่อผู้ดูแลเพื่อตรวจสอบรายการก่อนส่งซองใหม่"
        ].join("\n")
      );

      return;
    }
  }

  // Step 4: Notify user.
  await editOriginalResponse(
    interaction,
    [
      "✅ **เติมเงินสำเร็จ**",
      `💰 จำนวนเงิน: **${formatBaht(result.amountSatang)}**`,
      "👛 เงินถูกเพิ่มเข้า Wallet ของคุณแล้ว"
    ].join("\n")
  );
}

// ---------- Discord Signature Verification ----------

async function verifyDiscordSignature(request, body, env) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");

  if (
    !signature ||
    !timestamp ||
    !/^\d+$/.test(timestamp)
  ) {
    return false;
  }

  const requestTime = Number(timestamp);

  if (
    !Number.isSafeInteger(requestTime) ||
    Math.abs(Date.now() / 1000 - requestTime) > 300
  ) {
    return false;
  }

  const publicKeyBytes = hexToBytes(
    env.DISCORD_PUBLIC_KEY,
    32
  );

  const signatureBytes = hexToBytes(signature, 64);

  const key = await crypto.subtle.importKey(
    "raw",
    publicKeyBytes,
    { name: "Ed25519" },
    false,
    ["verify"]
  );

  return crypto.subtle.verify(
    { name: "Ed25519" },
    key,
    signatureBytes,
    new TextEncoder().encode(timestamp + body)
  );
}

// ---------- Worker ----------

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("PRYVEX STORE API", { status: 200 });
    }

    try {
      const body = await request.text();

      const valid = await verifyDiscordSignature(
        request,
        body,
        env
      );

      if (!valid) {
        return new Response("Invalid signature", { status: 401 });
      }

      const interaction = JSON.parse(body);

      // Discord PING.
      if (interaction.type === 1) {
        return Response.json({ type: 1 });
      }

      // Refresh guild commands: remove the old /licence command and add /setup.
      if (interaction.type === 2 && ["store", "setup"].includes(interaction.data?.name)) {
        ctx.waitUntil(ensureSlashCommands(env).catch(error => logError("Slash command registration:", error)));
      }

      // /store — public storefront.
      if (interaction.type === 2 && interaction.data?.name === "store") {
        if (!isAllowedStoreChannel(interaction.channel_id)) {
          return ephemeral("คำสั่ง /store ใช้งานได้เฉพาะในห้องร้านค้าที่กำหนดเท่านั้น");
        }
        return Response.json({ type: 4, data: buildStorePanel(env) });
      }

      // /setup — create the persistent public license panel in the configured channel.
      if (interaction.type === 2 && interaction.data?.name === "setup") {
        if (!isAllowedStoreChannel(interaction.channel_id)) {
          return ephemeral("คำสั่ง /setup ใช้งานได้เฉพาะในห้องที่กำหนดเท่านั้น");
        }
        if (!isAdministrator(interaction)) {
          return ephemeral("เฉพาะผู้ดูแลเซิร์ฟเวอร์เท่านั้นที่ใช้ /setup ได้");
        }
        return Response.json({ type: 4, data: persistentLicensePanel() });
      }

      // Buttons and select menus.
      if (interaction.type === 3) {
        const id = interaction.data?.custom_id;
        if (
          typeof id === "string" &&
          id.startsWith("pryvex_licence_") &&
          !isAllowedStoreChannel(interaction.channel_id)
        ) {
          return ephemeral("แผง License นี้ใช้งานได้เฉพาะในห้องที่กำหนดเท่านั้น");
        }
        if (id === "pryvex_topup") return handleTopup();
        if (id === "pryvex_balance") return await handleBalance(interaction, env);

        if (id === "pryvex_buy_license") {
          return Response.json({
            type: 4,
            data: {
              flags: 64,
              content: "Confirm purchase of a **Pryvex Permanent License** for **50.00 THB**? This license never expires.",
              components: [{ type: 1, components: [
                { type: 2, style: 3, label: "ยืนยันซื้อ", custom_id: "pryvex_buy_confirm" },
                { type: 2, style: 2, label: "ยกเลิก", custom_id: "pryvex_buy_cancel" }
              ]}]
            }
          });
        }
        if (id === "pryvex_buy_cancel") return ephemeral("ยกเลิกรายการแล้ว");
        if (id === "pryvex_buy_confirm") {
          ctx.waitUntil(processLicenseAction(interaction, env, "purchase").catch(async error => {
            logError("License purchase error:", error);
            await editOriginalResponse(interaction, "❌ ไม่สามารถซื้อ License ได้ในขณะนี้");
          }));
          return Response.json({ type: 5, data: { flags: 64 } });
        }
        if (id === "pryvex_licence_redeem") {
          return Response.json({
            type: 9,
            data: {
              custom_id: "pryvex_redeem_modal", title: "Redeem Pryvex License",
              components: [{ type: 1, components: [{
                type: 4, custom_id: "license_key", label: "License Key", style: 1,
                min_length: 12, max_length: 100, placeholder: "PRYVEX-XXXX-XXXX-XXXX", required: true
              }]}]
            }
          });
        }
        if (id === "pryvex_licence_getscript" || id === "pryvex_licence_resethwid") {
          const action = id.endsWith("getscript") ? "getscript" : "resethwid";
          ctx.waitUntil(showLicenseSelection(interaction, env, action).catch(async error => {
            logError("License selection error:", error);
            await editOriginalResponse(interaction, userFacingError(error, "ไม่สามารถโหลดรายการ License ได้"));
          }));
          return Response.json({ type: 5, data: { flags: 64 } });
        }
        if (id === "pryvex_licence_script_select" || id === "pryvex_licence_reset_select") {
          const action = id.endsWith("script_select") ? "getscript" : "resethwid";
          ctx.waitUntil(processLicenseAction(interaction, env, action).catch(async error => {
            logError("License action error:", error);
            await editOriginalResponse(interaction, userFacingError(error, "❌ ดำเนินการไม่สำเร็จ"));
          }));
          return Response.json({ type: 5, data: { flags: 64 } });
        }
      }

      // Redeem modal.
      if (interaction.type === 5 && interaction.data?.custom_id === "pryvex_redeem_modal") {
        ctx.waitUntil(processLicenseAction(interaction, env, "redeem").catch(async error => {
          logError("License redeem error:", error);
          await editOriginalResponse(interaction, userFacingError(error, "❌ Redeem ไม่สำเร็จ"));
        }));
        return Response.json({ type: 5, data: { flags: 64 } });
      }

      // Existing TrueMoney modal.
      if (
        interaction.type === 5 &&
        interaction.data?.custom_id === "pryvex_topup_modal"
      ) {
        ctx.waitUntil(
          processTopup(interaction, env).catch(async error => {
            logError("Background top-up error:", error);

            try {
              await editOriginalResponse(
                interaction,
                "❌ เกิดข้อผิดพลาดระหว่างดำเนินการ รายการอาจต้องตรวจสอบโดยผู้ดูแล กรุณาอย่าส่งซองเดิมซ้ำ"
              );
            } catch (editError) {
              logError("Discord response update error:", editError);
            }
          })
        );

        return Response.json({
          type: 5,
          data: { flags: 64 }
        });
      }

      return ephemeral("PRYVEX STORE API connected!");

    } catch (error) {
      logError("PRYVEX Worker error:", error);

      return new Response("Request error", { status: 400 });
    }
  }
};