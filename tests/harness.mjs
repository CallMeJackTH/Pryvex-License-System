import { state } from "./fake-supabase.mjs";
export { state };
export const ORIGIN = "https://panel.test";
export const IDS = { owner: "111111111111111111", admin: "222222222222222222", stranger: "333333333333333333", dbadmin: "444444444444444444" };
const env = { SUPABASE_URL: "https://x.test", SUPABASE_SERVICE_ROLE_KEY: "service-secret", KEY_HASH_SECRET: "k",
  DEVICE_HASH_SECRET: "d", LICENSE_ENCRYPTION_SECRET: "e", ADMIN_DISCORD_IDS: IDS.admin,
  OWNER_DISCORD_IDS: IDS.owner, ALLOWED_ORIGINS: ORIGIN };
export const handlers = {};
export async function load(name) {
  let handler;
  globalThis.Deno = { env: { get: k => env[k] }, serve: h => { handler = h; } };
  await import(`../supabase/functions/${name}/index.ts`);
  handlers[name] = handler;
  return async (action, body = {}, who, origin = ORIGIN) => {
    const headers = { "Content-Type": "application/json", Origin: origin };
    if (who) headers.Authorization = "Bearer " + who;
    const res = await handler(new Request("https://x.test", { method: "POST", headers, body: JSON.stringify({ action, ...body }) }));
    return { status: res.status, headers: res.headers, body: await res.json() };
  };
}
export function reset() {
  state.failInsert.clear();
  state.tables = Object.fromEntries(["license_keys", "license_key_revocations", "license_events", "license_active_sessions",
    "license_player_history", "dashboard_admins", "dashboard_audit_log"].map(t => [t, []]));
  state.users = Object.fromEntries(Object.entries(IDS).map(([name, id]) =>
    [name, { id: name, identities: [{ provider: "discord", identity_data: { sub: id } }] }]));
}
