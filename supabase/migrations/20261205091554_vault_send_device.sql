-- Sending a vault to another Mac (docs/architecture/teams-vault.md, "Sending a vault to another Mac").
--
-- The join path took four presses on two Macs (Share…, Ask to join, Approve, Open shared vault). Now the Mac that
-- holds the key sends: it lists the Macs it can reach (the user's own other Macs, and a workspace admin's teammates'
-- Macs), seals the vault key to each one picked, and the other Mac only accepts. No request row: the sender is the
-- one deciding, and it sees the destination's fingerprint in its own picker.
--
-- The trust this relies on is the same as Ask to join's: Supabase serves each Mac's real public key. The sender's
-- main works the fingerprint out from the key it seals to, and send_vault_device refuses when the device's key on the
-- server isn't that key any more, so what the sender saw is what it sealed to.

-- Which Mac sent a grant, so the receiving Mac can say "m5air shared aimhuge/weft with this Mac".
alter table public.vault_grants add column if not exists granted_by_device uuid references public.devices(id) on delete set null;

-- The Macs a vault (or a workspace, before its vault exists) can be sent to: the caller's own other Macs, and, for an
-- admin, the Macs of everyone else in the workspace. Not a Mac that already holds the vault at its current key.
create or replace function private.vault_send_targets(p_org_id uuid, p_vault_id uuid default null)
returns table (device_id uuid, device_name text, person text, public_key text, mine boolean, last_seen_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.name,
         coalesce(pr.display_name, pr.name, pr.email, 'A teammate'),
         d.public_key, d.user_id = auth.uid(), d.last_seen_at
    from public.devices d
    join public.org_memberships m on m.org_id = p_org_id and m.user_id = d.user_id
    left join public.profiles pr on pr.id = d.user_id
   where auth.uid() is not null
     and private.is_org_member(p_org_id)
     and d.revoked_at is null
     and d.kind = 'desktop'
     and (d.user_id = auth.uid() or private.is_org_role(p_org_id, 'admin'))
     and (p_vault_id is null or not exists (
           select 1 from public.vault_grants g join public.vaults v on v.id = g.vault_id
            where g.vault_id = p_vault_id and v.org_id = p_org_id and g.device_id = d.id and g.key_version = v.current_key_version
         ))
   order by d.user_id = auth.uid() desc, d.last_seen_at desc nulls last;
$$;

-- The send: the vault key sealed to one Mac in the sender's own main, stored here. The sender's Mac must hold the
-- key; the target must be the caller's own Mac or the caller an admin; the target's key must be the one sealed to.
create or replace function private.send_vault_device(p_vault_id uuid, p_device_id uuid, p_public_key text, p_wrapped_key text, p_key_version integer, p_from_device uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_vault public.vaults%rowtype;
  v_device public.devices%rowtype;
begin
  select * into v_vault from public.vaults where id = p_vault_id;
  if v_user is null or v_vault.id is null or not private.is_org_member(v_vault.org_id) then
    raise exception 'That vault isn''t in a workspace you belong to.';
  end if;
  if v_vault.grants_closed_at is not null then
    raise exception 'This project isn''t shared with the team any more.';
  end if;
  if p_key_version <> v_vault.current_key_version then
    raise exception 'This vault''s key has moved on. Pull it and try again.';
  end if;
  if not exists (
    select 1 from public.vault_grants g join public.devices d on d.id = g.device_id
     where g.vault_id = v_vault.id and g.key_version = p_key_version and d.id = p_from_device and d.user_id = v_user and d.revoked_at is null
  ) then
    raise exception 'This Mac doesn''t hold that vault''s key.';
  end if;
  select * into v_device from public.devices where id = p_device_id and revoked_at is null;
  if v_device.id is null then
    raise exception 'That Mac has been removed.';
  end if;
  if v_device.public_key is distinct from p_public_key then
    raise exception 'That Mac''s key changed since you picked it. Open Send to… again.';
  end if;
  if v_device.user_id <> v_user and not private.is_org_role(v_vault.org_id, 'admin') then
    raise exception 'Only an admin can send a vault to a teammate''s Mac.';
  end if;
  if not exists (select 1 from public.org_memberships where org_id = v_vault.org_id and user_id = v_device.user_id) then
    raise exception 'That person isn''t in the workspace.';
  end if;
  if v_vault.repo is not null and v_device.user_id <> v_user and not private.can_use_repo(v_vault.org_id, v_vault.repo, v_device.user_id) then
    raise exception 'That person can''t use this repo.';
  end if;
  insert into public.vault_grants (vault_id, device_id, key_version, wrapped_key, granted_by, granted_by_device)
    values (v_vault.id, v_device.id, p_key_version, p_wrapped_key, v_user, p_from_device)
    on conflict (vault_id, device_id, key_version) do nothing;
  insert into public.vault_events (vault_id, actor_user_id, actor_email, device_id, action, metadata)
    values (v_vault.id, v_user, (select email from auth.users where id = v_user), v_device.id, 'device.added', jsonb_build_object('key_version', p_key_version, 'device', v_device.name, 'sent', true));
  -- An Ask to join from that Mac is answered by this.
  delete from public.pending_device_grants where vault_id = v_vault.id and matched_device_id = v_device.id;
  return v_device.id;
end;
$$;

-- What was sent to the caller's own Macs, and from where: the receiving side's "m5air shared aimhuge/weft with this
-- Mac · Accept". The sender's Mac may not be visible to the receiver under devices' RLS, hence the definer.
create or replace function private.incoming_vault_shares()
returns table (vault_id uuid, repo text, device_public_key text, from_device text, from_person text, granted_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select g.vault_id, v.repo, d.public_key, f.name,
         coalesce(pr.display_name, pr.name, pr.email, 'A teammate'), g.granted_at
    from public.vault_grants g
    join public.vaults v on v.id = g.vault_id and g.key_version = v.current_key_version
    join public.devices d on d.id = g.device_id and d.user_id = auth.uid() and d.revoked_at is null
    left join public.devices f on f.id = g.granted_by_device
    left join public.profiles pr on pr.id = g.granted_by
   where g.granted_by_device is not null and g.granted_by_device <> g.device_id;
$$;

create or replace function public.vault_send_targets(p_org_id uuid, p_vault_id uuid default null)
returns table (device_id uuid, device_name text, person text, public_key text, mine boolean, last_seen_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from private.vault_send_targets(p_org_id, p_vault_id); $$;

create or replace function public.send_vault_device(p_vault_id uuid, p_device_id uuid, p_public_key text, p_wrapped_key text, p_key_version integer, p_from_device uuid)
returns uuid language sql security invoker set search_path = ''
as $$ select private.send_vault_device(p_vault_id, p_device_id, p_public_key, p_wrapped_key, p_key_version, p_from_device); $$;

create or replace function public.incoming_vault_shares()
returns table (vault_id uuid, repo text, device_public_key text, from_device text, from_person text, granted_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from private.incoming_vault_shares(); $$;

revoke all on function private.vault_send_targets(uuid, uuid) from public, anon;
revoke all on function private.send_vault_device(uuid, uuid, text, text, integer, uuid) from public, anon;
revoke all on function private.incoming_vault_shares() from public, anon;
grant execute on function private.vault_send_targets(uuid, uuid) to authenticated;
grant execute on function private.send_vault_device(uuid, uuid, text, text, integer, uuid) to authenticated;
grant execute on function private.incoming_vault_shares() to authenticated;

revoke all on function public.vault_send_targets(uuid, uuid) from public, anon;
revoke all on function public.send_vault_device(uuid, uuid, text, text, integer, uuid) from public, anon;
revoke all on function public.incoming_vault_shares() from public, anon;
grant execute on function public.vault_send_targets(uuid, uuid) to authenticated;
grant execute on function public.send_vault_device(uuid, uuid, text, text, integer, uuid) to authenticated;
grant execute on function public.incoming_vault_shares() to authenticated;
