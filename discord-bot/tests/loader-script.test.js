import test from "node:test";
import assert from "node:assert/strict";
import {
  HANDOFF_CODE,
  ROOT_LOADER_URL,
  SCRIPT_CODE,
  createLoaderScript
} from "../src/loader-script.js";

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
