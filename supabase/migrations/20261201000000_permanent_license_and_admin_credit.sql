-- PRYVEX: permanent license purchase (50 THB) and secure admin wallet credits.
-- Existing product ID is retained so deployed Discord Worker integrations stay compatible.

insert into public.store_products(id,name,description,price,is_active)
values(
  '00000000-0000-0000-0000-000000000501',
  'Pryvex Permanent License',
  'Premium License - Permanent, no expiry',
  50.00,
  true
)
on conflict(id) do update
set name=excluded.name,
    description=excluded.description,
    price=excluded.price,
    is_active=true,
    updated_at=now();

create or replace function public.purchase_license_with_wallet(
  p_discord_id text,
  p_key_hash text,
  p_key_prefix text,
  p_key_encrypted text
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_balance numeric;
  v_product_id uuid := '00000000-0000-0000-0000-000000000501';
  v_order_id uuid;
  v_license_id uuid;
  v_price numeric;
begin
  if p_discord_id !~ '^[0-9]{17,20}$' then
    raise exception 'INVALID_DISCORD_ID';
  end if;
  if coalesce(p_key_hash,'')='' or coalesce(p_key_encrypted,'')='' then
    raise exception 'INVALID_LICENSE_DATA';
  end if;

  select price into v_price
  from public.store_products
  where id=v_product_id and is_active=true
  for share;
  if not found then raise exception 'PRODUCT_UNAVAILABLE'; end if;

  insert into public.store_wallets(discord_id,balance)
  values(p_discord_id,0)
  on conflict(discord_id) do nothing;

  select balance into v_balance
  from public.store_wallets
  where discord_id=p_discord_id
  for update;

  if v_balance < v_price then
    return jsonb_build_object(
      'success',false,
      'code','INSUFFICIENT_BALANCE',
      'balance',v_balance,
      'price',v_price
    );
  end if;

  -- NULL expiry and NULL duration_hours represent a permanent license.
  insert into public.license_keys(
    key_hash,key_prefix,key_encrypted,status,plan,expires_at,
    duration_hours,discord_id_label,store_product_id
  )
  values(
    p_key_hash,p_key_prefix,p_key_encrypted,'active','premium',
    null,null,p_discord_id,v_product_id
  )
  returning id into v_license_id;

  insert into public.store_orders(discord_id,product_id,license_id,amount,status)
  values(p_discord_id,v_product_id,v_license_id,v_price,'completed')
  returning id into v_order_id;

  update public.store_wallets
  set balance=balance-v_price,updated_at=now()
  where discord_id=p_discord_id
  returning balance into v_balance;

  insert into public.store_wallet_transactions(
    discord_id,transaction_type,amount,reference,description,metadata
  )
  values(
    p_discord_id,'purchase',v_price,'LICENSE-'||v_order_id::text,
    'Purchased Pryvex Permanent License',
    jsonb_build_object(
      'order_id',v_order_id,
      'license_id',v_license_id,
      'permanent',true,
      'direction','debit'
    )
  );

  insert into public.license_events(license_id,event_type,detail)
  values(
    v_license_id,'discord_store_purchase',
    jsonb_build_object(
      'discord_user_id',p_discord_id,
      'order_id',v_order_id,
      'permanent',true,
      'price',v_price
    )
  );

  return jsonb_build_object(
    'success',true,
    'order_id',v_order_id,
    'license_id',v_license_id,
    'balance',v_balance,
    'price',v_price,
    'permanent',true
  );
end;
$$;

create or replace function public.admin_adjust_store_wallet(
  p_discord_id text,
  p_amount numeric,
  p_reference text,
  p_description text default 'Manual wallet credit from Pryvex Admin Panel',
  p_metadata jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_balance numeric;
  v_existing public.store_wallet_transactions%rowtype;
begin
  if p_discord_id !~ '^[0-9]{17,20}$' then
    raise exception 'INVALID_DISCORD_ID';
  end if;
  if p_amount is null or p_amount<=0 or p_amount>100000 or p_amount<>round(p_amount,2) then
    raise exception 'INVALID_AMOUNT';
  end if;
  if p_reference is null or length(p_reference)<12 or length(p_reference)>180 then
    raise exception 'INVALID_REFERENCE';
  end if;

  insert into public.store_wallets(discord_id,balance)
  values(p_discord_id,0)
  on conflict(discord_id) do nothing;

  select balance into v_balance
  from public.store_wallets
  where discord_id=p_discord_id
  for update;

  select * into v_existing
  from public.store_wallet_transactions
  where reference=p_reference;

  if found then
    if v_existing.discord_id<>p_discord_id
       or v_existing.transaction_type<>'admin_adjustment'
       or v_existing.amount<>p_amount then
      raise exception 'REFERENCE_CONFLICT';
    end if;
    return jsonb_build_object('success',true,'duplicate',true,'balance',v_balance);
  end if;

  update public.store_wallets
  set balance=balance+p_amount,updated_at=now()
  where discord_id=p_discord_id
  returning balance into v_balance;

  insert into public.store_wallet_transactions(
    discord_id,transaction_type,amount,reference,description,metadata
  )
  values(
    p_discord_id,'admin_adjustment',p_amount,p_reference,
    left(coalesce(p_description,'Manual wallet credit'),250),
    coalesce(p_metadata,'{}'::jsonb)||jsonb_build_object('direction','credit')
  );

  return jsonb_build_object('success',true,'duplicate',false,'balance',v_balance);
end;
$$;

revoke all on function public.purchase_license_with_wallet(text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.purchase_license_with_wallet(text,text,text,text)
  to service_role;

revoke all on function public.admin_adjust_store_wallet(text,numeric,text,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.admin_adjust_store_wallet(text,numeric,text,text,jsonb)
  to service_role;
