// Browser smoke test: real pages + real Edge Function code, fake auth and database.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { load, handlers, reset, state, ORIGIN } from "./harness.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
await load("license-api"); await load("admin-api");
const stub = `window.supabase={createClient(){const s=window.__token?{access_token:window.__token,user:{id:window.__token}}:null;
 return{auth:{getSession:async()=>({data:{session:s}}),onAuthStateChange(){},signOut:async()=>({}),signInWithOAuth:async()=>({})}}}};`;
const types = { html: "text/html", js: "text/javascript", css: "text/css" };

async function open(browser, path, token, errors, viewport = { width: 1280, height: 800 }) {
  const page = await browser.newPage({ viewport });
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => /Content Security Policy/.test(m.text()) && !/fonts/.test(m.text()) && errors.push(m.text()));
  page.on("dialog", d => d.accept());
  await page.addInitScript(t => { window.__token = t; }, token);
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === ORIGIN) {
      const file = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
      try { return route.fulfill({ body: await readFile(`web${file}`), contentType: types[file.split(".").pop()] }); }
      catch { return route.fulfill({ status: 404 }); }
    }
    if (url.host === "cdn.jsdelivr.net") return route.fulfill({ body: stub, contentType: types.js });
    const handler = handlers[url.pathname.split("/").pop()];
    if (url.pathname.endsWith("script-gate")) return route.fulfill({ json: { scripts: [] }, headers: { "Access-Control-Allow-Origin": "*" } });
    if (!handler) return route.abort();
    const res = await handler(new Request(req.url(), { method: req.method(),
      headers: { ...(await req.allHeaders()), origin: ORIGIN }, body: req.postData() ?? undefined }));
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
  });
  await page.goto(ORIGIN + path);
  return page;
}

test("existing pages and new dashboard", { timeout: 90000 }, async () => {
  reset();
  const browser = await chromium.launch(), errors = [];
  try {
    const old = await open(browser, "/admin.html", "admin", errors);
    await old.getByText("Admin verified").waitFor();
    await old.click("#generate-btn");
    await old.waitForFunction(() => document.querySelector("#generated-keys").value.startsWith("PRYVEX-"));
    const scripts = await open(browser, "/scripts.html", "admin", errors);
    await scripts.getByText("No scripts added yet.").waitFor();

    const out = await open(browser, "/dashboard/", null, errors);
    assert.equal(await out.locator("#app").isVisible(), false);
    const denied = await open(browser, "/dashboard/", "stranger", errors);
    await denied.getByText("not authorized").waitFor();
    assert.equal(await denied.locator("#nav").isVisible(), false);

    const admin = await open(browser, "/dashboard/#licenses", "admin", errors);
    await admin.getByRole("button", { name: "Disable" }).click();
    await admin.getByRole("button", { name: "Enable" }).waitFor();
    assert.equal(state.tables.license_keys[0].status, "disabled");
    assert.equal(await admin.locator("#team-link").isVisible(), false);
    assert.equal(await admin.getByRole("button", { name: "Ban" }).count(), 0);

    const owner = await open(browser, "/dashboard/#team", "owner", errors);
    await owner.getByLabel("Discord ID").fill("444444444444444444");
    await owner.getByRole("button", { name: "Add admin" }).click();
    await owner.getByRole("button", { name: "Remove access" }).waitFor();
    for (const view of ["overview", "customers", "activity"]) {
      await owner.goto(`${ORIGIN}/dashboard/#${view}`);
      await owner.waitForFunction(() => !document.querySelector("#view").textContent.includes("Loading"));
      assert.equal(await owner.locator("#view .inline-message").count(), 0, view);
    }
    await owner.goto(`${ORIGIN}/dashboard/#overview`);
    await owner.getByText("Total licenses").waitFor();
    await owner.screenshot({ path: "/tmp/desktop.png" });
    const phone = await open(browser, "/dashboard/#licenses", "owner", errors, { width: 390, height: 844 });
    await phone.getByRole("button", { name: "Ban" }).waitFor();
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
    await phone.screenshot({ path: "/tmp/phone.png" });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
