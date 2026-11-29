// In-memory stand-in for supabase-js. Covers only the calls the Edge Functions make.
// It does NOT validate real database columns, constraints, grants or RLS.
import { randomUUID } from "node:crypto";
export const state = { tables: {}, users: {}, failInsert: new Set() };
const defaults = {
  license_keys: () => ({ id: randomUUID(), status: "active", plan: "premium", expires_at: null,
    bound_device_hash: null, discord_id_label: null, last_verified_at: null, created_at: new Date().toISOString() }),
  license_events: () => ({ id: randomUUID(), detail: {}, created_at: new Date().toISOString() }),
  dashboard_admins: () => ({ added_at: new Date().toISOString(), revoked_at: null }),
  dashboard_audit_log: () => ({ id: randomUUID(), created_at: new Date().toISOString() }),
};
const test = (row, col, op, val) => {
  const v = row[col];
  if (op === "eq") return String(v) === String(val);
  if (op === "is") return (val === null || val === "null") ? v == null : v === val;
  if (op === "in") return val.includes(v);
  if (op === "ilike") return new RegExp("^" + val.replace(/%/g, ".*") + "$", "i").test(v ?? "");
  if (v == null) return false;
  return op === "gt" ? v > val : op === "gte" ? v >= val : op === "lte" ? v <= val : v < val;
};
class Query {
  constructor(table) { this.table = table; this.filters = []; this.op = "select"; }
  select(cols, opts) { this.cols = cols; this.opts = opts; return this; }
  insert(v) { this.op = "insert"; this.values = v; return this; }
  upsert(v, o) { this.op = "upsert"; this.values = v; this.key = o.onConflict; return this; }
  update(v) { this.op = "update"; this.values = v; return this; }
  delete() { this.op = "delete"; return this; }
  where(c, o, v) { this.filters.push(r => test(r, c, o, v)); return this; }
  eq(c, v) { return this.where(c, "eq", v); }
  in(c, v) { return this.where(c, "in", v); }
  is(c, v) { return this.where(c, "is", v); }
  gt(c, v) { return this.where(c, "gt", v); }
  gte(c, v) { return this.where(c, "gte", v); }
  lte(c, v) { return this.where(c, "lte", v); }
  ilike(c, v) { return this.where(c, "ilike", v); }
  not(c, o, v) { this.filters.push(r => !test(r, c, o, v)); return this; }
  or(expr) {
    const parts = expr.split(",").map(p => { const [c, o, ...v] = p.split("."); return [c, o, v.join(".")]; });
    this.filters.push(r => parts.some(p => test(r, ...p))); return this;
  }
  order(c, o = {}) { this.sort ??= [c, o.ascending !== false]; return this; }
  limit(n) { this.max = n; return this; }
  range(a, b) { this.slice = [a, b + 1]; return this; }
  maybeSingle() { this.one = true; return this; }
  single() { this.one = true; return this; }
  run() {
    const rows = state.tables[this.table];
    if (!rows) return { data: null, error: { code: "PGRST205", message: "missing table " + this.table } };
    const match = () => rows.filter(r => this.filters.every(f => f(r)));
    let out = [];
    if (this.op === "insert" || this.op === "upsert") {
      if (state.failInsert.has(this.table)) return { data: null, error: { message: "insert failed" } };
      for (const v of [this.values].flat()) {
        const old = this.op === "upsert" && rows.find(r => r[this.key] === v[this.key]);
        const row = old ? Object.assign(old, v) : { ...(defaults[this.table]?.() ?? {}), ...v };
        if (!old) rows.push(row);
        out.push(row);
      }
    } else {
      out = match();
      if (this.op === "update") out.forEach(r => Object.assign(r, this.values));
      if (this.op === "delete") state.tables[this.table] = rows.filter(r => !out.includes(r));
    }
    const count = out.length;
    if (this.sort) { const [c, asc] = this.sort; out = [...out].sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)); }
    if (this.slice) out = out.slice(...this.slice);
    if (this.max) out = out.slice(0, this.max);
    if (this.opts?.head) return { data: null, count, error: null };
    const pick = this.cols && this.cols !== "*" ? this.cols.split(",").map(c => c.trim()) : null;
    const data = structuredClone(pick ? out.map(r => Object.fromEntries(pick.map(c => [c, r[c] ?? null]))) : out);
    return { data: this.one ? data[0] ?? null : data, count, error: null };
  }
  then(ok, bad) { return Promise.resolve().then(() => this.run()).then(ok, bad); }
}
export function createClient() {
  return {
    from: t => new Query(t),
    auth: { getUser: async token => state.users[token]
      ? { data: { user: state.users[token] }, error: null }
      : { data: { user: null }, error: { message: "bad token" } } },
    rpc: async (_n, p) => {
      const k = state.tables.license_keys.find(r => r.key_hash === p.p_key_hash && r.status === "active" &&
        (!r.bound_device_hash || r.bound_device_hash === p.p_device_hash));
      if (!k) return { data: [], error: null };
      k.bound_device_hash ??= p.p_device_hash; k.discord_id_label ??= p.p_discord_id_label;
      return { data: [{ license_id: k.id, license_status: k.status, expires_at: k.expires_at }], error: null };
    },
  };
}
