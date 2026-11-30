import test from "node:test";
import assert from "node:assert/strict";
import {
  HANDOFF_CODE,
  ROOT_LOADER_URL,
  SCRIPT_CODE,
  createLoaderScript
} from "../src/loader-script.js";
import { calculateRedeemedExpiry } from "../src/license-utils.js";

test("creates the exact supported Pryvex loader format", () => {
  const script = createLoaderScript("PRYVEX-ABCD1234-EFGH5678-IJKL9012");
  assert.equal(script, [
    'getgenv().Key = "PRYVEX-ABCD1234-EFGH5678-IJKL9012"',
    'getgenv().PryvexHandoffCode = "' + HANDOFF_CODE + '"',
    'getgenv().Code = "' + SCRIPT_CODE + '"',
    "",
    'loadstring(game:HttpGet("' + ROOT_LOADER_URL + '"))()'
  ].join("\n"));
});

test("normalizes lowercase keys", () => {
  assert.match(createLoaderScript("pryvex-abcd1234-efgh5678-ijkl9012"), /getgenv\(\)\.Key = "PRYVEX-ABCD1234-EFGH5678-IJKL9012"/);
});

test("rejects malformed keys instead of injecting Lua source", () => {
  for (const key of ["", "not-a-key", 'PRYVEX-AAAA"; print("injected") --']) {
    assert.throws(() => createLoaderScript(key), /invalid format/i);
  }
});

test("starts a duration license expiry on first redemption", () => {
  const redeemedAt = new Date("2026-11-30T12:00:00.000Z");
  assert.equal(
    calculateRedeemedExpiry(null, 24, redeemedAt),
    "2026-12-01T12:00:00.000Z"
  );
});

test("does not extend an existing expiry when a key is redeemed again", () => {
  const existing = "2026-12-05T12:00:00.000Z";
  assert.equal(
    calculateRedeemedExpiry(existing, 24, new Date("2026-11-30T12:00:00.000Z")),
    existing
  );
});

test("keeps lifetime keys without a duration", () => {
  assert.equal(calculateRedeemedExpiry(null, null, new Date()), null);
});
