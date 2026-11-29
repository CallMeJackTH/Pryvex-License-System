// UI only. Every permission check is enforced again by the admin-api Edge Function.
(() => {
  const cfg = window.PRYVEX_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const toast = (text) => {
    $("toast").textContent = text;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { $("toast").textContent = ""; }, 4200);
  };
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) {
    $("login-message").textContent = "Sign-in is unavailable. Check /config.js and your connection, then reload.";
    $("login-btn").disabled = true;
    return;
  }
  const endpoint = cfg.ADMIN_API_URL || `${cfg.SUPABASE_URL}/functions/v1/admin-api`;
  const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  let session = null, me = null, userId, renderId = 0;
  const filter = { page: 0, status: "all", q: "" };

  async function api(action, payload = {}) {
    const res = await fetch(endpoint, { method: "POST", body: JSON.stringify({ ...payload, action }),
      headers: { "Content-Type": "application/json", apikey: cfg.SUPABASE_ANON_KEY, Authorization: `Bearer ${session?.access_token}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // Text is only ever inserted as text nodes, never as HTML.
  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c !== null && c !== undefined));
    return node;
  }
  const date = (v, empty = "Never") => (v ? new Date(v).toLocaleString() : empty);
  const badge = (s) => el("span", { className: `status ${s}` }, s);
  function button(label, onClick, className = "secondary-btn") {
    const b = el("button", { type: "button", className }, label);
    b.onclick = async () => {
      b.disabled = true;
      try { await onClick(); } catch (e) { toast(e.message); } finally { b.disabled = false; }
    };
    return b;
  }
  async function change(question, action, payload, done) {
    if (!confirm(question)) return;
    await api(action, payload);
    toast(done);
    await render();
  }
  function table(heads, rows, empty) {
    const body = el("tbody");
    for (const cells of rows) {
      body.append(el("tr", {}, ...cells.map((c, i) => {
        const td = el("td", {}, c);
        td.dataset.label = heads[i];
        if (heads[i] === "Actions") td.className = "actions";
        return td;
      })));
    }
    if (!rows.length) body.append(el("tr", {}, el("td", { colSpan: heads.length }, empty)));
    return el("div", { className: "table-wrap" },
      el("table", {}, el("thead", {}, el("tr", {}, ...heads.map((h) => el("th", {}, h)))), body));
  }

  const views = {
    async overview() {
      const { stats } = await api("overview");
      const labels = { total: "Total licenses", active: "Active", expired: "Expired", disabled: "Disabled",
        banned: "Banned", bound: "Device bound", unlinked: "Not linked to Discord", live: "Live in the last minute" };
      return [el("div", { className: "stats-grid" }, ...Object.entries(labels).map(([key, label]) =>
        el("article", { className: "stat-card" }, el("span", {}, label), el("strong", {}, String(stats[key] ?? "Unavailable")))))];
    },
    async licenses() {
      const data = await api("licenses", filter);
      const search = el("input", { type: "search", value: filter.q, placeholder: "Key prefix or Discord ID" });
      search.setAttribute("aria-label", "Search licenses");
      const status = el("select", {}, ...["all", "active", "expired", "disabled", "banned"].map((s) => el("option", { value: s }, s === "all" ? "All statuses" : s)));
      status.value = filter.status;
      status.setAttribute("aria-label", "Filter by status");
      const form = el("form", { className: "filters" }, search, status, el("button", { className: "secondary-btn" }, "Search"));
      form.onsubmit = (e) => { e.preventDefault(); Object.assign(filter, { page: 0, q: search.value.trim(), status: status.value }); render(); };
      status.onchange = () => form.requestSubmit();
      const owner = me.role === "owner";
      const rows = data.licenses.map((l) => {
        const id = { license_id: l.id }, name = l.key_prefix;
        const set = (label, to, cls) => button(label, () => change(`${label} ${name}?`, "set_status", { ...id, status: to }, "License updated."), cls);
        const actions = el("div", { className: "actions" },
          l.device_bound ? button("Reset device", () => change(`Reset the device for ${name}?`, "reset_device", id, "Device reset.")) : null,
          l.status === "active" ? set("Disable", "disabled") : null,
          l.status === "disabled" || (l.status === "banned" && owner) ? set("Enable", "active") : null,
          l.status !== "banned" && owner ? set("Ban", "banned", "secondary-btn danger") : null);
        const expired = l.status === "active" && l.expires_at && new Date(l.expires_at) <= new Date();
        return [el("span", { className: "license-code" }, name), badge(expired ? "expired" : l.status), l.discord_id_label || "Not linked",
          l.device_bound ? "Bound" : "Not bound", date(l.expires_at), date(l.last_verified_at, "Not yet"), actions];
      });
      const pages = Math.max(1, Math.ceil(data.total / data.page_size));
      const prev = button("Previous", () => { filter.page--; return render(); });
      const next = button("Next", () => { filter.page++; return render(); });
      prev.disabled = filter.page <= 0;
      next.disabled = filter.page >= pages - 1;
      return [form, table(["License", "Status", "Discord ID", "Device", "Expires", "Last verified", "Actions"], rows, "No licenses match. Change the search or filter."),
        el("div", { className: "pager" }, prev, el("span", {}, `Page ${filter.page + 1} of ${pages}, ${data.total} ${data.total === 1 ? "license" : "licenses"}`), next)];
    },
    async customers() {
      const data = await api("customers");
      const rows = data.customers.map((c) => [c.discord_id, String(c.keys), String(c.active), `${c.redeemed} of ${c.keys}`,
        button("View licenses", () => { Object.assign(filter, { page: 0, status: "all", q: c.discord_id }); location.hash = "licenses"; })]);
      return [el("p", { className: "muted" }, "A linked ID can come from the script client. “Redeemed” counts links confirmed by a Discord redeem event." + (data.truncated ? " The list is partial." : "")),
        table(["Discord ID", "Keys", "Active status", "Redeemed", "Actions"], rows, "No licenses are linked to Discord yet.")];
    },
    async activity() {
      const data = await api("activity");
      return [el("h2", {}, "Dashboard changes"),
        table(["When", "Admin", "Action", "Target", "Detail"], data.audit.map((a) => [date(a.created_at), `${a.actor_discord_id} (${a.actor_role})`, a.action, a.target,
          a.detail?.to ? `${a.detail.from} to ${a.detail.to}` : "None"]), "No dashboard changes yet."),
        el("h2", {}, "License events"),
        table(["When", "Event", "License ID"], data.events.map((e) => [date(e.created_at), e.event_type, e.license_id || "Deleted"]), "No events yet.")];
    },
    async team() {
      const { members } = await api("team_list");
      const id = el("input", { placeholder: "Discord ID", inputMode: "numeric", required: true, pattern: "[0-9]{17,20}" });
      const label = el("input", { placeholder: "Name (optional)", maxLength: 80 });
      id.setAttribute("aria-label", "Discord ID");
      label.setAttribute("aria-label", "Name");
      const form = el("form", { className: "filters" }, id, label, el("button", { className: "primary-btn" }, "Add admin"));
      form.onsubmit = async (e) => {
        e.preventDefault();
        try { await change(`Give admin access to ${id.value}?`, "team_add", { discord_id: id.value, label: label.value }, "Admin added."); }
        catch (error) { toast(error.message); }
      };
      return [form, table(["Discord ID", "Name", "Role", "Managed in", "Actions"], members.map((m) => [m.discord_id, m.label || "Not set", m.role,
        m.source === "secret" ? "Server secrets" : "Dashboard",
        m.source === "secret" ? "None" : button("Remove access", () => change(`Remove access for ${m.discord_id}?`, "team_revoke", { discord_id: m.discord_id }, "Access removed."), "secondary-btn danger")]), "No team members.")];
    },
  };

  async function render() {
    if (!me) return;
    let name = location.hash.slice(1);
    if (!Object.hasOwn(views, name) || (name === "team" && me.role !== "owner")) name = "overview";
    const current = ++renderId;
    $("title").textContent = name[0].toUpperCase() + name.slice(1);
    for (const a of $("nav").querySelectorAll("a")) a.classList.toggle("active", a.getAttribute("href") === `#${name}`);
    $("view").replaceChildren(el("p", { className: "muted" }, "Loading…"));
    try {
      const nodes = await views[name]();
      if (current === renderId && me) $("view").replaceChildren(...nodes);
    } catch (error) {
      if (current === renderId) $("view").replaceChildren(el("p", { className: "inline-message" }, `${error.message}. Select Refresh to retry.`));
    }
  }

  async function apply(next) {
    session = next;
    const nextId = next?.user?.id ?? null;
    if (nextId === userId) return; // token refresh: keep the current view
    userId = nextId; me = null; renderId++;
    $("view").replaceChildren();
    $("app").hidden = $("nav").hidden = $("team-link").hidden = true;
    $("login").hidden = false;
    $("logout").hidden = !next;
    $("login-btn").hidden = !!next;
    $("who").textContent = next ? "Checking access…" : "Signed out";
    $("login-message").textContent = "";
    if (!next) return;
    try {
      const result = await api("me");
      if (userId !== nextId) return;
      me = result;
      $("who").textContent = me.role === "owner" ? "Owner" : "Admin";
      $("login").hidden = true;
      $("app").hidden = $("nav").hidden = false;
      $("team-link").hidden = me.role !== "owner";
      await render();
    } catch (error) {
      if (userId !== nextId) return;
      $("who").textContent = "No access";
      $("login-message").textContent = error.message;
    }
  }

  $("login-btn").onclick = async () => {
    const { error } = await client.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: `${location.origin}/dashboard/` } });
    if (error) $("login-message").textContent = error.message;
  };
  $("logout").onclick = async () => { await client.auth.signOut(); await apply(null); };
  $("refresh").onclick = () => render();
  window.addEventListener("hashchange", render);
  client.auth.onAuthStateChange((_event, s) => queueMicrotask(() => apply(s)));
  client.auth.getSession().then(({ data }) => apply(data.session));
})();
