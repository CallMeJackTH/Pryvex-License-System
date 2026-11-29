import test from "node:test";
import assert from "node:assert/strict";
import { load, reset, state, IDS } from "./harness.mjs";
const api = await load("admin-api");
const legacy = await load("license-api");
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const seed = (extra = {}) => { reset(); state.tables.license_keys.push({ id, key_prefix: "PRYVEX-ABCD1234-", key_hash: "SECRETHASH",
  key_encrypted: "SECRETBLOB", bound_device_hash: "SECRETDEVICE", status: "active", expires_at: null,
  discord_id_label: IDS.stranger, created_at: "2026-11-01T00:00:00Z", ...extra }); };

test("authentication and authorization", async () => {
  seed();
  assert.equal((await api("me")).status, 401);
  assert.equal((await api("me", {}, "forged")).status, 401);
  assert.equal((await api("me", {}, "stranger")).status, 403);
  assert.equal((await api("me", {}, "owner")).body.role, "owner");
  assert.equal((await api("me", {}, "admin")).body.role, "admin");
  state.users.stranger.user_metadata = { sub: IDS.owner, role: "owner" };
  assert.equal((await api("me", { discord_id: IDS.owner, role: "owner" }, "stranger")).status, 403);
  state.users.stranger.identities = [{ provider: "github", identity_data: { sub: IDS.owner } }];
  assert.equal((await api("me", {}, "stranger")).status, 403);
});
test("missing migration fails closed but secret-listed admins still sign in", async () => {
  seed(); delete state.tables.dashboard_admins; delete state.tables.dashboard_audit_log;
  assert.equal((await api("me", {}, "dbadmin")).status, 503);
  assert.equal((await api("me", {}, "admin")).status, 200);
  assert.equal((await api("reset_device", { license_id: id }, "admin")).status, 503);
  assert.equal(state.tables.license_keys[0].bound_device_hash, "SECRETDEVICE");
});
test("owner manages team; revoke is immediate and keeps the row", async () => {
  seed();
  const who = { discord_id: IDS.dbadmin };
  assert.equal((await api("team_add", who, "admin")).status, 403);
  assert.equal((await api("team_add", who, "owner")).status, 200);
  assert.equal((await api("me", {}, "dbadmin")).body.role, "admin");
  assert.equal((await api("team_list", {}, "dbadmin")).status, 403);
  assert.equal((await legacy("list", {}, "dbadmin")).status, 403);
  assert.equal((await api("team_revoke", who, "owner")).status, 200);
  assert.equal((await api("me", {}, "dbadmin")).status, 403);
  assert.equal(state.tables.dashboard_admins.length, 1);
  assert.equal((await api("team_revoke", { discord_id: IDS.owner }, "owner")).status, 409);
});
test("no secrets leave the server", async () => {
  seed();
  for (const action of ["overview", "licenses", "customers", "activity"]) {
    const res = await api(action, {}, "owner");
    assert.equal(res.status, 200, action);
    assert.doesNotMatch(JSON.stringify(res.body), /SECRET|key_hash|key_encrypted/);
  }
});
test("status rules and audit trail", async () => {
  seed();
  const set = (status, who) => api("set_status", { license_id: id, status }, who);
  assert.equal((await set("banned", "admin")).status, 403);
  assert.equal((await set("disabled", "admin")).status, 200);
  assert.equal((await set("banned", "owner")).status, 200);
  assert.equal((await set("active", "admin")).status, 403);
  assert.equal(state.tables.dashboard_audit_log.length, 2);
  state.failInsert.add("dashboard_audit_log");
  assert.equal((await set("active", "owner")).status, 503);
  assert.equal(state.tables.license_keys[0].status, "banned");
});
test("filters, search and unproven ownership", async () => {
  seed({ expires_at: "2020-01-01T00:00:00Z" });
  const total = async (body) => (await api("licenses", body, "admin")).body.total;
  assert.equal(await total({ status: "expired" }), 1);
  assert.equal(await total({ status: "active" }), 0);
  assert.equal(await total({ q: "PRYVEX-ABCD1234-FFFF" }), 1);
  assert.equal((await api("licenses", { q: "a%,b" }, "admin")).status, 400);
  assert.equal((await api("customers", {}, "admin")).body.customers[0].redeemed, 0);
});
test("CORS only for allowed origins", async () => {
  reset();
  assert.equal((await api("me", {}, "owner", "https://evil.test")).headers.get("Access-Control-Allow-Origin"), "null");
});
