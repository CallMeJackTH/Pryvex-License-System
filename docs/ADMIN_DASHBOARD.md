# Admin Dashboard: deploy and test

## Deploy, in order
1. Run `supabase/audit/preflight.sql` on the live project. Continue only if both `name_collisions` are null, and:
   - `license_keys` has id, key_prefix, status, expires_at, bound_device_hash, discord_id_label, created_at, updated_at, last_verified_at
   - `license_events` has license_id, event_type, detail, created_at
2. Back up, then run `supabase/migrations/20261129000000_dashboard_admin_tables.sql` in the SQL Editor.
   Then `supabase migration repair --status applied 20261129000000`. Avoid `db push` until migration history is checked.
3. Set the secret `OWNER_DISCORD_IDS`. Keep `ADMIN_DISCORD_IDS` and `ALLOWED_ORIGINS` as they are.
4. Deploy only the new function: `supabase functions deploy admin-api --no-verify-jwt`
   (it verifies sessions itself). Do not redeploy `license-api`: the live version may differ from the repo.
5. In Supabase Auth URL configuration add `https://YOUR-DOMAIN/dashboard/` as a redirect URL.
6. Deploy `web/`, then open `/dashboard/`. Check `/admin.html`, `/scripts.html`, the bot and one script launch.

## Roles
| Action | Admin | Owner |
|---|---|---|
| View overview, licenses, customers, activity | Yes | Yes |
| Disable, enable, reset device | Yes | Yes |
| Ban, unban | No | Yes |
| Manage dashboard admins | No | Yes |

## Rollback
Delete the `admin-api` function and remove `web/dashboard/` and `web/vercel.json`. The new tables can remain.

## Offline tests (Node 22)
    node --experimental-strip-types --import ./tests/register.mjs --test tests/baseline.test.mjs tests/admin-api.test.mjs tests/e2e.test.mjs
The browser test needs Playwright with Chromium. Tests use a fake database and fake sign-in:
they do not check SQL, RLS, Discord OAuth, the bot, the Lua clients or `script-gate`.
