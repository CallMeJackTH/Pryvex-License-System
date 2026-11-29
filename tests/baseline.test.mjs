// Characterises the EXISTING license-api. These must stay green after every change.
import test from "node:test";
import assert from "node:assert/strict";
import { load, reset, state, IDS } from "./harness.mjs";
const api = await load("license-api");
const device = { device_id: "device-0001" };

test("existing key lifecycle", async () => {
  reset();
  const made = await api("generate", { count: 2 }, "admin");
  assert.equal(made.status, 200);
  const key = made.body.keys[0];
  assert.equal((await api("verify", { key, ...device })).body.valid, true);
  assert.equal((await api("verify", { key, device_id: "device-0002" })).body.code, "DEVICE_MISMATCH");
  const listed = (await api("list", {}, "admin")).body.licenses.find(l => l.key === key);
  const id = { license_id: listed.id };
  await api("set_status", { ...id, status: "disabled" }, "admin");
  assert.equal((await api("verify", { key, ...device })).body.code, "KEY_DISABLED");
  await api("set_status", { ...id, status: "active" }, "admin");
  await api("reset_hwid", id, "admin");
  assert.equal((await api("verify", { key, device_id: "device-0002" })).body.valid, true);
  await api("delete", id, "admin");
  assert.equal((await api("verify", { key, ...device })).body.code, "KEY_DELETED");
});
test("existing admin gate", async () => {
  reset();
  assert.equal((await api("list")).status, 401);
  assert.equal((await api("list", {}, "stranger")).status, 403);
});
test("existing Discord redeem starts expiry", async () => {
  reset();
  const [key] = (await api("generate", { duration_days: 2 }, "admin")).body.keys;
  const res = await api("discord_redeem", { key, discord_id: IDS.stranger }, "service-secret");
  assert.equal(res.body.success, true);
  assert.ok(state.tables.license_keys[0].expires_at);
});
test("known bug: ban_user_keys rejects a valid Discord ID", async () => {
  reset();
  assert.equal((await api("ban_user_keys", { discord_id: IDS.stranger }, "admin")).status, 400);
});
test("known bug: player history never shows online", async () => {
  reset();
  const now = new Date().toISOString();
  state.tables.license_active_sessions.push({ roblox_user_id: 5, last_seen_at: now });
  state.tables.license_player_history.push({ roblox_user_id: 5, last_seen_at: now });
  assert.equal((await api("list_player_history", {}, "admin")).body.players[0].online, false);
});
