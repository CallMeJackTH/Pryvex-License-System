-- PRYVEX Discord Worker integration. Additive migration only.
create table if not exists public.bot_api_credentials(name text primary key,secret_sha256 text not null,is_active boolean not null default true,updated_at timestamptz not null default now());
alter table public.bot_api_credentials enable row level security;
revoke all on public.bot_api_credentials from anon,authenticated;
insert into public.store_products(id,name,description,price,is_active) values('00000000-0000-0000-0000-000000000501','Pryvex License 30 Days','Premium License - 30 Days',5.00,true) on conflict(id) do update set name=excluded.name,description=excluded.description,price=excluded.price,is_active=true,updated_at=now();
create table if not exists public.license_hwid_resets(discord_id text primary key check(discord_id ~ '^[0-9]{17,20}$'),last_reset_at timestamptz not null default now());
alter table public.license_hwid_resets enable row level security;
revoke all on public.license_hwid_resets from anon,authenticated;
create or replace function public.credit_store_wallet(p_discord_id text,p_amount numeric,p_reference text,p_description text default 'Discord wallet top-up',p_metadata jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_balance numeric;
begin
 if p_discord_id !~ '^[0-9]{17,20}$' then raise exception 'INVALID_DISCORD_ID'; end if;
 if p_amount is null or p_amount<=0 or p_amount>100000 then raise exception 'INVALID_AMOUNT'; end if;
 if p_reference is null or length(p_reference)<8 or length(p_reference)>180 then raise exception 'INVALID_REFERENCE'; end if;
 insert into public.store_wallets(discord_id,balance) values(p_discord_id,0) on conflict(discord_id) do nothing;
 select balance into v_balance from public.store_wallets where discord_id=p_discord_id for update;
 if exists(select 1 from public.store_wallet_transactions where reference=p_reference) then return jsonb_build_object('success',true,'duplicate',true,'balance',v_balance); end if;
 update public.store_wallets set balance=balance+p_amount,updated_at=now() where discord_id=p_discord_id returning balance into v_balance;
 insert into public.store_wallet_transactions(discord_id,transaction_type,amount,reference,description,metadata) values(p_discord_id,'topup',p_amount,p_reference,left(coalesce(p_description,''),250),coalesce(p_metadata,'{}'::jsonb)||jsonb_build_object('direction','credit'));
 insert into public.store_topups(discord_id,amount,channel,transfer_at,transaction_ref,status,verification_note,reviewed_at) values(p_discord_id,p_amount,'truemoney',now(),p_reference,'approved','Automatically verified by Pryvex Discord Worker',now());
 return jsonb_build_object('success',true,'duplicate',false,'balance',v_balance);
end; $$;
create or replace function public.purchase_license_with_wallet(p_discord_id text,p_key_hash text,p_key_prefix text,p_key_encrypted text) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_balance numeric; v_product_id uuid:='00000000-0000-0000-0000-000000000501'; v_order_id uuid; v_license_id uuid; v_price numeric:=5.00;
begin
 if p_discord_id !~ '^[0-9]{17,20}$' then raise exception 'INVALID_DISCORD_ID'; end if;
 if coalesce(p_key_hash,'')='' or coalesce(p_key_encrypted,'')='' then raise exception 'INVALID_LICENSE_DATA'; end if;
 insert into public.store_wallets(discord_id,balance) values(p_discord_id,0) on conflict(discord_id) do nothing;
 select balance into v_balance from public.store_wallets where discord_id=p_discord_id for update;
 if v_balance<v_price then return jsonb_build_object('success',false,'code','INSUFFICIENT_BALANCE','balance',v_balance,'price',v_price); end if;
 insert into public.license_keys(key_hash,key_prefix,key_encrypted,status,plan,expires_at,duration_hours,discord_id_label,store_product_id) values(p_key_hash,p_key_prefix,p_key_encrypted,'active','premium',now()+interval '30 days',720,p_discord_id,v_product_id) returning id into v_license_id;
 insert into public.store_orders(discord_id,product_id,license_id,amount,status) values(p_discord_id,v_product_id,v_license_id,v_price,'completed') returning id into v_order_id;
 update public.store_wallets set balance=balance-v_price,updated_at=now() where discord_id=p_discord_id returning balance into v_balance;
 insert into public.store_wallet_transactions(discord_id,transaction_type,amount,reference,description,metadata) values(p_discord_id,'purchase',v_price,'LICENSE-'||v_order_id::text,'Purchased Pryvex License 30 Days',jsonb_build_object('order_id',v_order_id,'license_id',v_license_id,'duration_days',30,'direction','debit'));
 insert into public.license_events(license_id,event_type,detail) values(v_license_id,'discord_store_purchase',jsonb_build_object('discord_user_id',p_discord_id,'order_id',v_order_id));
 return jsonb_build_object('success',true,'order_id',v_order_id,'license_id',v_license_id,'balance',v_balance);
end; $$;
create or replace function public.discord_reset_hwid(p_license_id uuid,p_discord_id text,p_is_admin boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_license public.license_keys%rowtype; v_last_reset timestamptz;
begin
 if p_discord_id !~ '^[0-9]{17,20}$' then raise exception 'INVALID_DISCORD_ID'; end if;
 select * into v_license from public.license_keys where id=p_license_id for update;
 if not found then raise exception 'LICENSE_NOT_FOUND'; end if;
 if not coalesce(p_is_admin,false) and v_license.discord_id_label<>p_discord_id then raise exception 'NOT_LICENSE_OWNER'; end if;
 if not coalesce(p_is_admin,false) then
  insert into public.license_hwid_resets(discord_id,last_reset_at) values(p_discord_id,'epoch'::timestamptz) on conflict(discord_id) do nothing;
  select last_reset_at into v_last_reset from public.license_hwid_resets where discord_id=p_discord_id for update;
  if v_last_reset>now()-interval '24 hours' then return jsonb_build_object('success',false,'code','COOLDOWN','next_reset_at',v_last_reset+interval '24 hours'); end if;
  update public.license_hwid_resets set last_reset_at=now() where discord_id=p_discord_id;
 end if;
 update public.license_keys set bound_device_hash=null,updated_at=now() where id=p_license_id;
 insert into public.license_events(license_id,event_type,detail) values(p_license_id,case when coalesce(p_is_admin,false) then 'admin_reset_device' else 'discord_reset_hwid' end,jsonb_build_object('discord_user_id',p_discord_id));
 return jsonb_build_object('success',true);
end; $$;
revoke all on function public.credit_store_wallet(text,numeric,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.credit_store_wallet(text,numeric,text,text,jsonb) to service_role;
revoke all on function public.purchase_license_with_wallet(text,text,text,text) from public,anon,authenticated;
grant execute on function public.purchase_license_with_wallet(text,text,text,text) to service_role;
revoke all on function public.discord_reset_hwid(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.discord_reset_hwid(uuid,text,boolean) to service_role;
do $$ declare v_inserted text; begin
 insert into public.store_wallets(discord_id,balance) values('1297355863794778142',10.00) on conflict(discord_id) do nothing returning discord_id into v_inserted;
 if v_inserted is not null then insert into public.store_wallet_transactions(discord_id,transaction_type,amount,reference,description,metadata) values('1297355863794778142','admin_adjustment',10.00,'D1-MIGRATION-20261129-1297355863794778142','Imported existing Discord wallet balance from Cloudflare D1',jsonb_build_object('source','Cloudflare D1','original_balance_satang',1000,'direction','credit')); end if;
end; $$;