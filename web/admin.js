(() => {
  const cfg = window.PRYVEX_CONFIG;
  const $ = (id) => document.getElementById(id);

  // Theme preference: saved locally on this device.
  const themeToggle = $("theme-toggle");
  const savedTheme = localStorage.getItem("pryvex-theme");
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  function applyTheme(theme) {
    const dark = theme === "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    if (themeToggle) {
      themeToggle.setAttribute("aria-pressed", String(dark));
      themeToggle.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
      themeToggle.innerHTML = dark ? "☀ <span>Light mode</span>" : "☾ <span>Dark mode</span>";
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = dark ? "#12131c" : "#1b1c29";
  }
  applyTheme(savedTheme || (prefersDark ? "dark" : "light"));
  themeToggle?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("pryvex-theme", next);
    applyTheme(next);
  });

  const message = (text) => {
    $("global-message").textContent = text || "";
    if (text) {
      clearTimeout(message.timer);
      message.timer = setTimeout(() => { $("global-message").textContent = ""; }, 4200);
    }
  };

  // Clipboard API requires a secure context and may be blocked by embedded browsers.
  // Use execCommand as a compatibility fallback for older browsers.
  async function copyText(value) {
    if (!value) throw new Error("Nothing to copy.");
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        return;
      }
    } catch (_) {}

    const field = document.createElement("textarea");
    field.value = value;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    field.style.pointerEvents = "none";
    document.body.appendChild(field);
    field.focus();
    field.select();
    field.setSelectionRange(0, field.value.length);
    let copied = false;
    try { copied = document.execCommand("copy"); } catch (_) {}
    field.remove();
    if (!copied) throw new Error("Clipboard unavailable. Select the key and copy it manually.");
  }

  if (!cfg || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !cfg.LICENSE_API_URL) {
    $("login-message").textContent = "Configuration missing. Copy config.example.js to config.js and fill public Supabase values.";
    $("login-btn").disabled = true;
    return;
  }

  const supabase = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  let session = null;
  let licenseCache = [];
  const selectedLicenseIds = new Set();

  async function api(action, payload = {}) {
    if (!session?.access_token) throw new Error("Please sign in again.");
    const response = await fetch(cfg.LICENSE_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${session.access_token}`,
        "apikey": cfg.SUPABASE_ANON_KEY
      },
      body: JSON.stringify({ action, ...payload })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  async function refreshSessions() {
    const data = await api("list_sessions");
    const sessions = data.sessions || [];
    const tbody = $("session-rows");
    tbody.replaceChildren();

    if (!sessions.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.textContent = "No players currently reporting an active session.";
      tr.append(td);
      tbody.append(tr);
      return;
    }

    for (const item of sessions) {
      const tr = document.createElement("tr");
      const player = document.createElement("td");
      player.dataset.label = "Roblox player";
      const name = document.createElement("strong");
      name.className = "player-name";
      name.textContent = item.roblox_display_name || item.roblox_username || "Unknown";
      const handle = document.createElement("div");
      handle.className = "muted";
      handle.style.fontSize = "11px";
      handle.textContent = item.roblox_username ? "@" + item.roblox_username : "Username unavailable";
      player.append(handle, name);

      const userId = document.createElement("td");
      userId.dataset.label = "User ID";
      userId.textContent = item.roblox_user_id ? String(item.roblox_user_id) : "Unavailable";

      const license = document.createElement("td");
      license.dataset.label = "License";
      license.textContent = item.license?.key_prefix || "Unknown";

      const place = document.createElement("td");
      place.dataset.label = "Place ID";
      place.textContent = item.place_id ? String(item.place_id) : "Unavailable";

      const job = document.createElement("td");
      job.dataset.label = "Job ID";
      job.className = "job-id-cell";
      const jobText = document.createElement("code");
      jobText.textContent = item.game_id || "Unavailable";
      job.append(jobText);
      if (item.game_id) {
        const copyJob = document.createElement("button");
        copyJob.type = "button";
        copyJob.className = "copy-key-btn";
        copyJob.textContent = "Copy Job ID";
        copyJob.addEventListener("click", async () => {
          try { await copyText(item.game_id); message("Job ID copied."); }
          catch (error) { message(error.message); }
        });
        job.append(copyJob);
      }

      const lastSeen = document.createElement("td");
      lastSeen.dataset.label = "Last seen";
      lastSeen.textContent = item.last_seen_at ? new Date(item.last_seen_at).toLocaleTimeString() : "Unknown";

      tr.append(player, userId, license, place, job, lastSeen);
      tbody.append(tr);
    }
  }

  async function refreshHistory() {
    const data = await api("list_player_history");
    const players = data.players || [];
    const tbody = $("history-rows");
    tbody.replaceChildren();

    if (!players.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.textContent = "No player history recorded yet. Players will appear after their next license check-in.";
      tr.append(td);
      tbody.append(tr);
      return;
    }

    for (const item of players) {
      const tr = document.createElement("tr");
      const player = document.createElement("td");
      player.dataset.label = "Roblox player";
      const name = document.createElement("strong");
      name.className = "player-name";
      name.textContent = item.roblox_display_name || item.roblox_username || "Unknown";
      const handle = document.createElement("div");
      handle.className = "muted";
      handle.style.fontSize = "11px";
      handle.textContent = item.roblox_username ? "@" + item.roblox_username : "Username unavailable";
      player.append(handle, name);

      const userId = document.createElement("td");
      userId.dataset.label = "User ID";
      userId.textContent = String(item.roblox_user_id || "Unavailable");

      const status = document.createElement("td");
      status.dataset.label = "Status";
      const badge = document.createElement("span");
      badge.className = item.online ? "status active" : "status";
      badge.textContent = item.online ? "Online" : "Offline";
      status.append(badge);

      const license = document.createElement("td");
      license.dataset.label = "License";
      license.textContent = item.license?.key_prefix || "License deleted";

      const firstSeen = document.createElement("td");
      firstSeen.dataset.label = "First seen";
      firstSeen.textContent = item.first_seen_at ? new Date(item.first_seen_at).toLocaleString() : "Unknown";

      const lastSeen = document.createElement("td");
      lastSeen.dataset.label = "Last seen";
      lastSeen.textContent = item.last_seen_at ? new Date(item.last_seen_at).toLocaleString() : "Unknown";

      tr.append(player, userId, status, license, firstSeen, lastSeen);
      tbody.append(tr);
    }
  }

  function renderLicenses() {
    const query = ($("search-input")?.value || "").trim().toLowerCase();
    const statusFilter = $("status-filter")?.value || "all";
    const rows = licenseCache.filter(item => {
      const matchesQuery = !query || String(item.key || item.key_prefix || "").toLowerCase().includes(query);
      const matchesStatus = statusFilter === "all" || item.status === statusFilter;
      return matchesQuery && matchesStatus;
    });

    const tbody = $("license-rows");
    tbody.replaceChildren();
    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 7;
      td.textContent = licenseCache.length ? "No licenses match this filter." : "No keys yet.";
      tr.append(td);
      tbody.append(tr);
      updateBulkControls(rows);
      return;
    }

    for (const item of rows) {
      const tr = document.createElement("tr");
      const selectCell = document.createElement("td");
      selectCell.dataset.label = "Select";
      selectCell.className = "select-col";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "license-row-checkbox";
      checkbox.checked = selectedLicenseIds.has(item.id);
      checkbox.setAttribute("aria-label", "Select license " + (item.key_prefix || item.id));
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selectedLicenseIds.add(item.id);
        else selectedLicenseIds.delete(item.id);
        updateBulkControls(rows);
      });
      selectCell.append(checkbox);
      tr.append(selectCell);

      const status = document.createElement("span");
      status.className = `status ${item.status}`;
      status.textContent = item.status;

      const values = [
        ["Status", status, ""],
        ["Device", item.bound_device_hash ? "Bound" : "Not bound", item.bound_device_hash ? "device-state bound" : "device-state"],
        ["Expires", item.expires_at ? new Date(item.expires_at).toLocaleString() : "Never", ""],
        ["Last verified", item.last_verified_at ? new Date(item.last_verified_at).toLocaleString() : "Not yet", ""]
      ];
      const licenseCell = document.createElement("td");
      licenseCell.dataset.label = "License";
      licenseCell.className = "license-cell";
      const keyText = document.createElement("span");
      keyText.className = "license-code";
      keyText.textContent = item.key || item.key_prefix || "Unavailable";
      licenseCell.append(keyText);
      const copyKeyButton = document.createElement("button");
      copyKeyButton.type = "button";
      copyKeyButton.className = "copy-key-btn";
      copyKeyButton.textContent = "Copy";
      copyKeyButton.disabled = !item.key;
      copyKeyButton.title = item.key ? "Copy full license key" : "This key predates encrypted key storage and cannot be recovered";
      copyKeyButton.addEventListener("click", async () => {
        try { await copyText(item.key); message("Full license key copied."); }
        catch (error) { message(error.message || "Clipboard unavailable."); }
      });
      licenseCell.append(copyKeyButton);
      tr.append(licenseCell);

      for (const [label, value, className] of values) {
        const td = document.createElement("td");
        td.dataset.label = label;
        if (className) {
          const span = document.createElement("span");
          span.className = className;
          span.textContent = value;
          td.append(span);
        } else if (value instanceof Node) td.append(value);
        else td.textContent = value;
        tr.append(td);
      }

      const actions = document.createElement("td");
      actions.dataset.label = "Actions";
      actions.className = "actions";
      const add = (label, fn, cls = "secondary-btn") => {
        const btn = document.createElement("button");
        btn.className = cls;
        btn.textContent = label;
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try { await fn(); await refresh(); message(`${label} completed.`); }
          catch (error) { message(error.message); }
          finally { btn.disabled = false; }
        });
        actions.append(btn);
      };
      add("Reset device", () => api("reset_hwid", { license_id: item.id }));
      add(item.status === "active" ? "Disable" : "Enable", () =>
        api("set_status", { license_id: item.id, status: item.status === "active" ? "disabled" : "active" })
      );
      add("Delete", async () => {
        if (!confirm("Delete this key permanently? Existing sessions will be disconnected at the next license check.")) return;
        await api("delete", { license_id: item.id });
        selectedLicenseIds.delete(item.id);
      }, "danger");
      tr.append(actions);
      tbody.append(tr);
    }
    updateBulkControls(rows);
  }

  function updateBulkControls(visibleRows) {
    const selectedCount = selectedLicenseIds.size;
    $("selected-license-count").textContent = `${selectedCount} selected`;
    $("delete-selected-btn").disabled = selectedCount === 0;
    const visibleIds = visibleRows.map(item => item.id);
    const selectedVisible = visibleIds.filter(id => selectedLicenseIds.has(id)).length;
    const selectAll = $("select-visible-licenses");
    selectAll.checked = visibleIds.length > 0 && selectedVisible === visibleIds.length;
    selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length;
  }

  $("select-visible-licenses").addEventListener("change", () => {
    const query = ($("search-input").value || "").trim().toLowerCase();
    const statusFilter = $("status-filter").value || "all";
    const visible = licenseCache.filter(item =>
      (!query || String(item.key || item.key_prefix || "").toLowerCase().includes(query)) &&
      (statusFilter === "all" || item.status === statusFilter)
    );
    for (const item of visible) {
      if ($("select-visible-licenses").checked) selectedLicenseIds.add(item.id);
      else selectedLicenseIds.delete(item.id);
    }
    renderLicenses();
  });

  $("delete-selected-btn").addEventListener("click", async () => {
    const ids = [...selectedLicenseIds];
    if (!ids.length) return;
    if (!confirm(`Delete ${ids.length} selected license key(s) permanently? This cannot be undone.`)) return;
    const btn = $("delete-selected-btn");
    btn.disabled = true;
    try {
      const result = await api("delete_many", { ids });
      selectedLicenseIds.clear();
      await refresh();
      await refreshUsers();
      message(`Deleted ${result.deleted_count || 0} selected license key(s).`);
    } catch (error) {
      message(error.message || "Could not delete selected keys.");
    } finally {
      btn.disabled = false;
      renderLicenses();
    }
  });

  $("delete-all-btn").addEventListener("click", async () => {
    if (!licenseCache.length) return message("There are no licenses to delete.");
    if (!confirm("DANGER: Delete ALL license keys in the database? Every key will be revoked and this cannot be undone.")) return;
    if (!confirm("Confirm again: permanently delete every license key?")) return;
    const btn = $("delete-all-btn");
    btn.disabled = true;
    try {
      const result = await api("delete_many", { all: true });
      selectedLicenseIds.clear();
      await refresh();
      await refreshUsers();
      message(`Deleted all licenses. ${result.deleted_count || 0} key(s) revoked.`);
    } catch (error) {
      message(error.message || "Could not delete all keys.");
    } finally {
      btn.disabled = false;
      renderLicenses();
    }
  });

  async function refreshUsers() {
    const data = await api("list_users");
    const users = data.users || [];
    const root = $("discord-users-list");
    root.replaceChildren();
    if (!users.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No Discord-linked users yet.";
      root.append(empty);
      return;
    }
    for (const user of users) {
      const card = document.createElement("article");
      card.className = "panel discord-user-card";
      const head = document.createElement("div");
      head.className = "section-title";
      const identity = document.createElement("div");
      const name = document.createElement("h3");
      name.textContent = user.discord_name || "Discord user";
      const id = document.createElement("p");
      id.className = "muted";
      id.textContent = "Discord ID: " + user.discord_id;
      identity.append(name, id);
      const ban = document.createElement("button");
      ban.type = "button";
      ban.className = "danger";
      ban.textContent = "Ban member";
      ban.addEventListener("click", async () => {
        if (!confirm("Ban all licenses belonging to Discord ID " + user.discord_id + "? This action does not ban the member from Discord itself.")) return;
        ban.disabled = true;
        try {
          const result = await api("ban_user_keys", { discord_id: user.discord_id, reason: "Banned by administrator" });
          message("Banned " + (result.banned_keys || 0) + " license key(s). Discord server ban is not connected yet.");
          await refreshUsers();
          await refresh();
        } catch (error) { message(error.message); }
        finally { ban.disabled = false; }
      });
      head.append(identity, ban);
      card.append(head);
      const list = document.createElement("div");
      list.className = "discord-user-keys";
      for (const key of user.keys || []) {
        const row = document.createElement("div");
        row.className = "discord-user-key";
        const label = document.createElement("span");
        label.textContent = (key.key_prefix || "License") + " · " + String(key.status || "unknown").toUpperCase();
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "danger";
        remove.textContent = "Delete key";
        remove.addEventListener("click", async () => {
          if (!confirm("Delete this license key permanently?")) return;
          remove.disabled = true;
          try {
            await api("delete", { license_id: key.id });
            message("License key deleted.");
            await refreshUsers();
            await refresh();
          } catch (error) { message(error.message); }
          finally { remove.disabled = false; }
        });
        row.append(label, remove);
        list.append(row);
      }
      card.append(list);
      root.append(card);
    }
  }

  async function refresh() {
    const data = await api("list");
    licenseCache = data.licenses || [];
    $("total-count").textContent = licenseCache.length;
    $("active-count").textContent = licenseCache.filter(x => x.status === "active").length;
    $("bound-count").textContent = licenseCache.filter(x => !!x.bound_device_hash).length;
    renderLicenses();
    await refreshSessions();
    await refreshHistory();
  }

  let sessionUpdateId = 0;
  async function updateSession(nextSession) {
    const updateId = ++sessionUpdateId;
    session = nextSession;
    const signedIn = !!session?.access_token;

    $("login-panel").hidden = signedIn;
    $("dashboard").hidden = !signedIn;
    $("session-state").textContent = signedIn ? "Signed in — checking admin access…" : "Signed out";

    if (!signedIn) {
      licenseCache = [];
      return;
    }

    try {
      await refresh();
      if (updateId !== sessionUpdateId) return;
      $("session-state").textContent = "Admin verified";
      $("login-message").textContent = "";
    } catch (error) {
      if (updateId !== sessionUpdateId) return;
      $("session-state").textContent = "Access denied";
      message(error.message);
      if (/not authorized|invalid session|authentication required/i.test(error.message)) {
        $("login-message").textContent = "Discord login succeeded, but this Discord account is not authorized as an administrator. Check ADMIN_DISCORD_IDS on the license API.";
      }
    }
  }

  $("login-btn").addEventListener("click", async () => {
    $("login-message").textContent = "Redirecting to Discord…";
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "discord",
      options: { redirectTo: `${window.location.origin}${window.location.pathname}` }
    });
    if (error) $("login-message").textContent = error.message;
  });

  $("logout-btn").addEventListener("click", async () => {
    await supabase.auth.signOut();
    await updateSession(null);
  });

  $("refresh-sessions-btn").addEventListener("click", async () => {
    const btn = $("refresh-sessions-btn");
    btn.disabled = true;
    try { await refreshSessions(); message("Active player list updated."); }
    catch (error) { message(error.message); }
    finally { btn.disabled = false; }
  });

  $("refresh-history-btn").addEventListener("click", async () => {
    const btn = $("refresh-history-btn");
    btn.disabled = true;
    try { await refreshHistory(); message("Player history updated."); }
    catch (error) { message(error.message); }
    finally { btn.disabled = false; }
  });

  $("refresh-users-btn")?.addEventListener("click", async () => {
    const btn = $("refresh-users-btn");
    btn.disabled = true;
    try { await refreshUsers(); message("Discord user list updated."); }
    catch (error) { message(error.message); }
    finally { btn.disabled = false; }
  });

  $("add-credit-btn")?.addEventListener("click", async () => {
    const btn = $("add-credit-btn");
    const result = $("credit-result");
    const discordId = $("credit-discord-id").value.trim();
    const amount = Number($("credit-amount").value);
    result.textContent = "";
    if (!/^\\d{17,20}$/.test(discordId)) {
      result.textContent = "Enter a valid 17 to 20 digit Discord User ID.";
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000 || Math.round(amount * 100) !== amount * 100) {
      result.textContent = "Enter an amount from 0.01 to 100000.00 THB with up to 2 decimal places.";
      return;
    }
    if (!confirm("Add " + amount.toFixed(2) + " THB to Discord user " + discordId + "?")) return;
    btn.disabled = true;
    try {
      const data = await api("admin_wallet_credit", { discord_id: discordId, amount });
      const balance = Number(data.balance);
      result.textContent = "Credit added successfully. New wallet balance: " + balance.toFixed(2) + " THB.";
      $("credit-amount").value = "";
      message("Wallet credit added successfully.");
    } catch (error) {
      result.textContent = error.message;
      message(error.message);
    } finally {
      btn.disabled = false;
    }
  });

  $("refresh-btn").addEventListener("click", async () => {
    const btn = $("refresh-btn");
    btn.disabled = true;
    try { await refresh(); message("License inventory updated."); }
    catch (error) { message(error.message); }
    finally { btn.disabled = false; }
  });

  $("generate-btn").addEventListener("click", async () => {
    const btn = $("generate-btn");
    btn.disabled = true;
    try {
      const count = Math.max(1, Math.min(100, Number($("key-count").value) || 1));
      const durationValue = $("key-duration-days").value.trim();
      const durationDays = durationValue === "" ? null : Number(durationValue);
      if (durationDays !== null && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650)) {
        throw new Error("Enter a whole number of days from 1 to 3650, or leave blank for no expiry.");
      }
      const data = await api("generate", { count, duration_days: durationDays });
      $("generated-keys").value = (data.keys || []).join("\n");
      await refresh();
      message(`Generated ${(data.keys || []).length} key(s). Copy and store them securely.`);
    } catch (error) {
      message(error.message);
    } finally {
      btn.disabled = false;
    }
  });

  $("copy-keys-btn").addEventListener("click", async () => {
    const value = $("generated-keys").value;
    if (!value) return message("There are no generated keys to copy.");
    try {
      await copyText(value);
      message("Keys copied to clipboard.");
    } catch (error) {
      message(error.message || "Clipboard unavailable; select and copy the keys manually.");
    }
  });

  $("search-input").addEventListener("input", renderLicenses);
  $("status-filter").addEventListener("change", renderLicenses);

  supabase.auth.onAuthStateChange((_event, nextSession) => {
    queueMicrotask(() => { void updateSession(nextSession); });
  });

  supabase.auth.getSession()
    .then(({ data, error }) => {
      if (error) throw error;
      return updateSession(data.session);
    })
    .catch(error => {
      $("login-message").textContent = "Could not restore your login session: " + error.message;
    });

  // Refresh live sessions independently of the license inventory.
  setInterval(() => {
    if (session?.access_token && !$("dashboard").hidden) {
      refreshSessions().catch(error => console.warn("Could not refresh active players:", error));
      refreshHistory().catch(error => console.warn("Could not refresh player history:", error));
    }
  }, 8000);

  const params = new URLSearchParams(window.location.search);
  const authError = params.get("error_description") || params.get("error");
  if (authError) $("login-message").textContent = authError;
})();
