-- Additive only: creates two new tables. Touches no existing table, function or row.
-- Plain CREATE (no IF NOT EXISTS) so a name collision aborts the whole transaction.
begin;

create table public.dashboard_admins (
  discord_id text primary key check (discord_id ~ '^[0-9]{17,20}$'),
  label text check (char_length(label) <= 80),
  added_by text not null,
  added_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by text
);

create table public.dashboard_audit_log (
  id bigint generated always as identity primary key,
  actor_discord_id text not null,
  actor_role text not null check (actor_role in ('owner', 'admin')),
  action text not null,
  target text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index dashboard_audit_log_created_at_idx on public.dashboard_audit_log (created_at desc);

-- Server only: RLS on with no policies, and no client grants.
alter table public.dashboard_admins enable row level security;
alter table public.dashboard_audit_log enable row level security;
revoke all on public.dashboard_admins, public.dashboard_audit_log from public, anon, authenticated;
-- Server may not delete admins or rewrite audit history.
revoke all on public.dashboard_admins, public.dashboard_audit_log from service_role;
grant select, insert, update on public.dashboard_admins to service_role;
grant select, insert on public.dashboard_audit_log to service_role;

commit;
