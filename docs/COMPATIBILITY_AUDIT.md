# PRYVEX Admin Dashboard: compatibility audit (29 Nov 2026)

## Scope and limits
- Source: uploaded `Pryvex-License-System-main.zip`.
- The live database was NOT inspected. The code points to Supabase project `yfsmtoetvajschaeyagc`; the connected account gets "permission denied" for it. The only visible project (`Ppp`) is paused, is not referenced by the code, and was not touched.
- The schema below is inferred from SQL files and code.

## Codebase
| Area | Contents |
|---|---|
| `web/` | Static site: License Console (`admin.html`), Protected Lua (`scripts.html`) |
| `supabase/functions/license-api` | verify, discord_redeem, discord_get_script, list, list_users, list_sessions, list_player_history, generate, reset_hwid, set_status, delete, ban_user_keys |
| `discord-bot/` | /redeem, /license, /help; writes to the database with the service-role key |
| `lua/` | Loaders and game scripts (not modified) |

Not found: any store, product, order or payment code. If PRYVEX STORE lives in another repository, it still needs to be audited.

## Database
| Object | Used by | Defined in repo? |
|---|---|---|
| license_keys | API, bot | Yes, but `duration_hours` is missing |
| license_events | API, bot | Yes |
| license_key_revocations | API | Yes |
| claim_license_device() | API | Yes |
| license_active_sessions | API | **No** |
| license_player_history | API | **No** |
| protected_lua_handoffs | migration | **No** (only altered) |
| script tables and `script-gate` function | scripts.js, ProtectedLoader.lua | **No** source at all |

A fresh install from this repo would fail. Run `supabase/audit/preflight.sql` (read-only) on the live project to confirm the real schema.

## Findings
1. **Critical: exposed access code.** `discord-bot/.env.example` holds a 64-hex `PRYVEX_HANDOFF_CODE`. Treat it as leaked: revoke it, issue a new one, blank the example. Deleting the line does not remove it from git history.
2. **High: bot redeem never starts expiry.** The bot's /redeem sets only `discord_id_label`; the API's `discord_redeem` also sets `expires_at`. Duration keys redeemed through the repo's bot do not expire.
3. **High: ownership can be claimed by the client.** `verify` stores a client-supplied `discord_id` on unlinked keys, and the bot treats that field as ownership.
4. **High: very frequent polling.** `loader.lua` calls `startMonitor` with no interval, so it checks every 0.5 s (README says 30 s). Each success inserts a `license_events` row: up to about 170,000 per client per day.
5. **Medium: "Ban member" is broken.** `ban_user_keys` uses `\\d` in its regex and rejects valid IDs (reproduced in tests).
6. **Medium: player history always shows Offline** (operator precedence in `list_player_history`; reproduced).
7. Low: light-theme toggle has no light CSS; CDN imports are unpinned; list limits above 1000 may be capped by the API's default row limit.

None of these were changed.

## Integration decisions
- New Edge Function `admin-api` and new page `web/dashboard/`. Existing routes, pages, bot and Lua are untouched.
- Owner: `OWNER_DISCORD_IDS` secret. Admin: existing `ADMIN_DISCORD_IDS`, or rows an Owner adds to `dashboard_admins`.
- Admins added in the dashboard do not gain access to the legacy console or `script-gate`.
- Key generation, full-key viewing, deletion and scripts stay in the existing pages.
- Migration adds two tables only: `dashboard_admins`, `dashboard_audit_log`.
