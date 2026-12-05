-- Your own Macs get your vaults with no one pressing anything (docs/architecture/teams-vault.md, "Your own Macs").
--
-- 1. The account key. Each Weft account has one X25519 keypair whose 32-byte seed lives only in the user's iCloud
--    Keychain (a synchronizable item, written by Weft's signed keychain helper). Its public half is here. Any of the
--    user's Macs that holds a vault seals the vault key to it (vault_account_grants, like the recovery key's grant);
--    a new Mac that finds the seed in its iCloud Keychain opens every one of those after one Touch ID and grants itself.
-- 2. The email fallback, for a Mac without that iCloud Keychain. The Mac asks weft.zip to email the account's address a
--    "Confirm this Mac" link naming the Mac and its fingerprint; once confirmed, any of the user's holder Macs seals
--    every vault it holds to that Mac on its own (confirmed_device_gaps), with no Touch ID.
--
-- Nothing here holds a vault key: only public keys and sealed boxes.

create table if not exists public.account_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  public_key text not null,
  created_by_device uuid references public.devices(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.account_keys enable row level security;
create policy "account_keys: read own" on public.account_keys for select using ((select auth.uid()) = user_id);
-- The first key wins; replacing it would strand every grant sealed to the old one, so there is no update policy.
create policy "account_keys: add own" on public.account_keys for insert with check (
  (select auth.uid()) = user_id
  and (created_by_device is null or exists (select 1 from public.devices d where d.id = created_by_device and d.user_id = (select auth.uid()) and d.revoked_at is null))
);

create table if not exists public.vault_account_grants (
  vault_id uuid not null references public.vaults(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  key_version integer not null,
  wrapped_key text not null,
  account_public_key text not null,
  granted_by_device uuid references public.devices(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (vault_id, user_id, key_version)
);
alter table public.vault_account_grants enable row level security;
create policy "vault_account_grants: read own" on public.vault_account_grants for select using ((select auth.uid()) = user_id);
create index if not exists vault_account_grants_user on public.vault_account_grants (user_id);

create table if not exists public.device_confirmations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete cascade,
  -- The key the email named: a confirmation is for this key, not for whatever the device row says later.
  public_key text not null,
  token_hash text not null unique,
  sent_to text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour',
  confirmed_at timestamptz
);
alter table public.device_confirmations enable row level security;
create policy "device_confirmations: read own" on public.device_confirmations for select using ((select auth.uid()) = user_id);
create index if not exists device_confirmations_device on public.device_confirmations (device_id);

-- Authorized single-account adoptions are distinguishable from a teammate's explicit Send.
alter table public.vault_grants add column account_path text
  check (account_path in ('icloud-keychain', 'confirmed-email'));

-- The vaults the caller's Macs hold at their current key that aren't sealed to the caller's account key yet.
create or replace function private.account_vault_gaps()
returns table (vault_id uuid, key_version integer, public_key text)
language sql stable security definer set search_path = ''
as $$
  select distinct v.id, v.current_key_version, k.public_key
    from public.vaults v
    join public.vault_grants g on g.vault_id = v.id and g.key_version = v.current_key_version
    join public.devices d on d.id = g.device_id and d.user_id = auth.uid() and d.revoked_at is null
    join public.account_keys k on k.user_id = auth.uid()
   where private.is_org_member(v.org_id) and v.grants_closed_at is null
     and (v.repo is null or private.can_use_repo(v.org_id, v.repo, auth.uid()))
     and not exists (select 1 from public.vault_account_grants a where a.vault_id = v.id and a.user_id = auth.uid() and a.key_version = v.current_key_version);
$$;

-- A holder Mac seals a vault it holds to the caller's own account key.
create or replace function private.grant_account_vault(p_vault_id uuid, p_wrapped_key text, p_key_version integer, p_from_device uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_vault public.vaults%rowtype;
  v_key text;
begin
  select * into v_vault from public.vaults where id = p_vault_id for share;
  if v_user is null or v_vault.id is null or v_vault.grants_closed_at is not null or not private.is_org_member(v_vault.org_id) then
    raise exception 'That vault isn''t in a workspace you belong to.';
  end if;
  if p_key_version is distinct from v_vault.current_key_version then
    raise exception 'This vault''s key has moved on. Pull it and try again.';
  end if;
  if not exists (
    select 1 from public.vault_grants g join public.devices d on d.id = g.device_id
     where g.vault_id = v_vault.id and g.key_version = p_key_version and d.id = p_from_device and d.user_id = v_user and d.revoked_at is null
  ) then
    raise exception 'This Mac doesn''t hold that vault''s key.';
  end if;
  perform private.require_vault_access(p_vault_id, v_user);
  select public_key into v_key from public.account_keys where user_id = v_user;
  if v_key is null then
    raise exception 'This account has no account key yet.';
  end if;
  insert into public.vault_account_grants (vault_id, user_id, key_version, wrapped_key, account_public_key, granted_by_device)
    values (v_vault.id, v_user, p_key_version, p_wrapped_key, v_key, p_from_device)
    on conflict (vault_id, user_id, key_version) do nothing;
end;
$$;

-- What a Mac of the caller's can open with the account key and doesn't hold yet.
create or replace function private.account_vaults_for(p_device_id uuid)
returns table (vault_id uuid, org_id uuid, repo text, key_version integer, wrapped_key text)
language sql stable security definer set search_path = ''
as $$
  select v.id, v.org_id, v.repo, a.key_version, a.wrapped_key
    from public.vault_account_grants a
    join public.vaults v on v.id = a.vault_id and a.key_version = v.current_key_version
    join public.account_keys k on k.user_id = a.user_id and k.public_key = a.account_public_key
   where a.user_id = auth.uid() and v.grants_closed_at is null
     and (v.repo is null or private.can_use_repo(v.org_id, v.repo, auth.uid()))
     and private.is_org_member(v.org_id)
     and exists (select 1 from public.devices d where d.id = p_device_id and d.user_id = auth.uid() and d.revoked_at is null)
     and not exists (select 1 from public.vault_grants g where g.vault_id = v.id and g.device_id = p_device_id and g.key_version = v.current_key_version);
$$;

-- A Mac that opened a vault with the account key grants itself (sealed to its own key, in its own main), and the
-- vault's event log says how it got in.
create or replace function private.self_grant_vault_device(p_vault_id uuid, p_device_id uuid, p_wrapped_key text, p_key_version integer, p_via text, p_public_key text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_vault public.vaults%rowtype;
  v_device public.devices%rowtype;
begin
  if p_via is distinct from 'icloud-keychain' then
    raise exception 'Unknown way in.';
  end if;
  select * into v_vault from public.vaults where id = p_vault_id for share;
  if v_user is null or v_vault.id is null or v_vault.grants_closed_at is not null or not private.is_org_member(v_vault.org_id) or p_key_version is distinct from v_vault.current_key_version then
    raise exception 'That vault isn''t one you can open here.';
  end if;
  perform private.require_vault_access(p_vault_id, v_user);
  select * into v_device from public.devices where id = p_device_id and user_id = v_user and public_key = p_public_key and revoked_at is null for share;
  if v_device.id is null then
    raise exception 'The device must be one of yours.';
  end if;
  if not exists (select 1 from public.vault_account_grants a where a.vault_id = v_vault.id and a.user_id = v_user and a.key_version = p_key_version) then
    raise exception 'That vault isn''t sealed to your account key.';
  end if;
  insert into public.vault_grants (vault_id, device_id, key_version, wrapped_key, granted_by, account_path)
    values (v_vault.id, v_device.id, p_key_version, p_wrapped_key, v_user, p_via)
    on conflict (vault_id, device_id, key_version) do nothing;
  if not found then return; end if;
  insert into public.vault_events (vault_id, actor_user_id, actor_email, device_id, action, metadata)
    values (v_vault.id, v_user, (select email from auth.users where id = v_user), v_device.id, 'device.added', jsonb_build_object('key_version', p_key_version, 'device', v_device.name, 'via', p_via));
  delete from public.pending_device_grants where vault_id = v_vault.id and matched_device_id = v_device.id;
end;
$$;

-- The caller's own Macs confirmed by email that lack a vault the calling Mac holds: the holder seals them on its own.
create or replace function private.confirmed_device_gaps()
returns table (vault_id uuid, key_version integer, device_id uuid, public_key text)
language sql stable security definer set search_path = ''
as $$
  select v.id, v.current_key_version, d.id, d.public_key
    from public.devices d
    join public.device_confirmations c on c.device_id = d.id and c.user_id = d.user_id and c.public_key = d.public_key and c.confirmed_at is not null
    join public.vaults v on private.is_org_member(v.org_id) and v.grants_closed_at is null and v.repo is not null and private.can_use_repo(v.org_id, v.repo, auth.uid())
   where d.user_id = auth.uid() and d.revoked_at is null
     and exists (
       select 1 from public.vault_grants g join public.devices mine on mine.id = g.device_id
        where g.vault_id = v.id and g.key_version = v.current_key_version and mine.user_id = auth.uid() and mine.revoked_at is null
     )
     and not exists (select 1 from public.vault_grants g where g.vault_id = v.id and g.device_id = d.id and g.key_version = v.current_key_version)
   group by v.id, v.current_key_version, d.id, d.public_key;
$$;

-- Where this Mac stands on the email path, and which of the user's Macs could seal to it.
create or replace function private.my_mac_confirmation(p_device_id uuid)
returns table (state text, sent_to text, holder text, holder_seen_at timestamptz, needs_email boolean)
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select d.* from public.devices d where d.id = p_device_id and d.user_id = auth.uid() and d.revoked_at is null
  ), c as (
    select c.* from public.device_confirmations c join mine on mine.id = c.device_id and mine.user_id = c.user_id and mine.public_key = c.public_key
     order by c.confirmed_at desc nulls last, c.created_at desc limit 1
  ), gaps as (
    select gap.vault_id, gap.key_version from private.confirmed_device_gaps() gap where gap.device_id = p_device_id
  ), h as (
    select d.name, d.last_seen_at from public.devices d
     where d.user_id = auth.uid() and d.revoked_at is null and d.id <> p_device_id
       and exists (select 1 from public.vault_grants g join gaps on gaps.vault_id = g.vault_id and gaps.key_version = g.key_version where g.device_id = d.id)
     order by d.last_seen_at desc nulls last limit 1
  )
  select case when c.confirmed_at is not null then
           case when exists (select 1 from gaps)
                then 'confirmed' else 'ready' end when c.expires_at > now() then 'sent' else 'none' end,
         c.sent_to, h.name, h.last_seen_at, exists (
           select 1 from public.vault_grants g join public.vaults v on v.id = g.vault_id and v.current_key_version = g.key_version
             join public.devices other on other.id = g.device_id and other.user_id = mine.user_id and other.revoked_at is null and other.id <> mine.id
            where v.grants_closed_at is null and v.repo is not null and private.is_org_member(v.org_id) and private.can_use_repo(v.org_id, v.repo, mine.user_id)
              and not exists (select 1 from public.vault_grants local_grant where local_grant.device_id = mine.id and local_grant.vault_id = v.id and local_grant.key_version = v.current_key_version)
              and not exists (select 1 from public.vault_account_grants a join public.account_keys k on k.user_id = a.user_id and k.public_key = a.account_public_key
                               where a.user_id = mine.user_id and a.vault_id = v.id and a.key_version = v.current_key_version)
         )
    from mine left join c on true left join h on true;
$$;

-- Recheck the emailed key under lock when the holder actually writes. A concurrent manual
-- grant wins on conflict and keeps its manual acceptance requirement.
create or replace function private.grant_confirmed_vault_device(p_vault_id uuid, p_device_id uuid, p_public_key text, p_wrapped_key text, p_key_version integer, p_from_device uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid();
begin
  perform 1 from public.devices d join public.device_confirmations c
      on c.device_id = d.id and c.user_id = d.user_id and c.public_key = d.public_key
    where d.id = p_device_id and d.user_id = uid and d.revoked_at is null and c.confirmed_at is not null
      and d.public_key = p_public_key and d.id <> p_from_device for share of d, c;
  if not found then raise exception 'This Mac is not confirmed for this key.'; end if;
  perform 1 from public.vaults v join public.vault_grants g on g.vault_id = v.id and g.key_version = v.current_key_version
    join public.devices d on d.id = g.device_id
    where v.id = p_vault_id and v.current_key_version = p_key_version and v.grants_closed_at is null
     and (v.repo is null or private.can_use_repo(v.org_id, v.repo, auth.uid()))
      and private.is_org_member(v.org_id) and d.id = p_from_device and d.user_id = uid and d.revoked_at is null
    for share of v, d, g;
  if not found then raise exception 'A current holder on this account is required.'; end if;
  insert into public.vault_grants (vault_id, device_id, key_version, wrapped_key, granted_by, account_path)
    values (p_vault_id, p_device_id, p_key_version, p_wrapped_key, uid, 'confirmed-email') on conflict do nothing;
  if not found then return; end if;
  insert into public.vault_events (vault_id, actor_user_id, actor_email, device_id, action, metadata)
    values (p_vault_id, uid, (select email from auth.users where id = uid), p_device_id, 'device.added',
            jsonb_build_object('via', 'confirmed-email', 'key_version', p_key_version, 'from_device', p_from_device));
  delete from public.pending_device_grants where vault_id = p_vault_id and matched_device_id = p_device_id;
end;
$$;

-- Replaying the device box also repairs a quit between the iCloud self-grant and the local write.
create or replace function private.my_account_device_grants(p_device_id uuid)
returns table (vault_id uuid, org_id uuid, repo text, key_version integer, wrapped_key text, server_version bigint)
language sql stable security definer set search_path = ''
as $$
  select v.id, v.org_id, v.repo, g.key_version, g.wrapped_key, v.server_version::bigint
    from public.devices d join public.vault_grants g on d.id = g.device_id
    join public.vaults v on v.id = g.vault_id and v.current_key_version = g.key_version
   where d.user_id = auth.uid() and d.revoked_at is null and d.id = p_device_id
     and g.granted_by = d.user_id and g.account_path is not null and private.is_org_member(v.org_id)
     and v.repo is not null and private.can_use_repo(v.org_id, v.repo, auth.uid());
$$;

create or replace function public.my_account_device_grants(p_device_id uuid)
returns table (vault_id uuid, org_id uuid, repo text, key_version integer, wrapped_key text, server_version bigint)
language sql stable security invoker set search_path = '' as $$ select * from private.my_account_device_grants(p_device_id); $$;
create or replace function public.grant_confirmed_vault_device(p_vault_id uuid, p_device_id uuid, p_public_key text, p_wrapped_key text, p_key_version integer, p_from_device uuid)
returns void language sql security invoker set search_path = '' as $$ select private.grant_confirmed_vault_device(p_vault_id, p_device_id, p_public_key, p_wrapped_key, p_key_version, p_from_device); $$;

create or replace function public.account_vault_gaps()
returns table (vault_id uuid, key_version integer, public_key text)
language sql stable security invoker set search_path = '' as $$ select * from private.account_vault_gaps(); $$;
create or replace function public.grant_account_vault(p_vault_id uuid, p_wrapped_key text, p_key_version integer, p_from_device uuid)
returns void language sql security invoker set search_path = '' as $$ select private.grant_account_vault(p_vault_id, p_wrapped_key, p_key_version, p_from_device); $$;
create or replace function public.account_vaults_for(p_device_id uuid)
returns table (vault_id uuid, org_id uuid, repo text, key_version integer, wrapped_key text)
language sql stable security invoker set search_path = '' as $$ select * from private.account_vaults_for(p_device_id); $$;
create or replace function public.self_grant_vault_device(p_vault_id uuid, p_device_id uuid, p_wrapped_key text, p_key_version integer, p_via text, p_public_key text)
returns void language sql security invoker set search_path = '' as $$ select private.self_grant_vault_device(p_vault_id, p_device_id, p_wrapped_key, p_key_version, p_via, p_public_key); $$;
create or replace function public.my_mac_confirmation(p_device_id uuid)
returns table (state text, sent_to text, holder text, holder_seen_at timestamptz, needs_email boolean)
language sql stable security invoker set search_path = '' as $$ select * from private.my_mac_confirmation(p_device_id); $$;
create or replace function public.confirmed_device_gaps()
returns table (vault_id uuid, key_version integer, device_id uuid, public_key text)
language sql stable security invoker set search_path = '' as $$ select * from private.confirmed_device_gaps(); $$;

do $$
declare f text;
begin
  foreach f in array array[
    'my_account_device_grants(uuid)', 'grant_confirmed_vault_device(uuid, uuid, text, text, integer, uuid)',
    'account_vault_gaps()', 'grant_account_vault(uuid, text, integer, uuid)', 'account_vaults_for(uuid)',
    'self_grant_vault_device(uuid, uuid, text, integer, text, text)', 'my_mac_confirmation(uuid)', 'confirmed_device_gaps()'
  ] loop
    execute format('revoke all on function private.%s from public, anon', f);
    execute format('grant execute on function private.%s to authenticated', f);
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- A new grant for the user's account reaches their other Macs live.
alter publication supabase_realtime add table public.vault_account_grants, public.device_confirmations;
