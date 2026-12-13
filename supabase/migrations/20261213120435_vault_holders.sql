-- Who has a vault (docs/architecture/teams-vault.md, "Who has it"): every computer holding a sealed copy of a vault's
-- key, whose it is, when and by which computer it was sent, and where it stands. A member reads this for any vault in
-- their workspace; RLS on vault_grants only shows a member their own devices' grants, and the names cross users, so
-- it is a security-definer function, like pending_vault_devices.
--
-- States:
--   has      the computer opened it: a device.adopted line (written by vault_adopted below, from the adopt in
--            electron/vault-store-shared.cjs), a write it made since the grant, or the computer that shared it first.
--   sent     a grant at the current key version, not opened yet.
--   asked    a computer asked to join (pending_device_grants, accepted and unexpired) and has no grant yet.
--   removed  the computer was removed, or the key was rotated around it.
--
-- And `device.adopted`: the receiving computer says it opened its grant. Nothing recorded acceptance before.

alter table public.vault_events drop constraint vault_events_action_check;
alter table public.vault_events add constraint vault_events_action_check check (action in (
  'secret.added', 'secret.changed', 'secret.removed',
  'secret.blank_added', 'secret.filled',
  'device.added', 'device.removed', 'device.adopted',
  'vault.rotated', 'vault.recovery_shown'
));

create or replace function private.vault_holders(p_vault_id uuid)
returns table (device_id uuid, device_name text, platform text, person text, mine boolean, state text,
               at timestamptz, granted_by text, key_version integer)
language sql
stable
security definer
set search_path = ''
as $$
  with v as (
    select id, org_id, current_key_version from public.vaults
     where id = p_vault_id and private.is_org_member(org_id)
  ),
  latest as (
    select distinct on (g.device_id) g.* from public.vault_grants g join v on v.id = g.vault_id
     order by g.device_id, g.key_version desc, g.granted_at desc
  ),
  held as (
    select l.device_id, d.name as device_name, d.platform, d.user_id, d.revoked_at,
           l.granted_at, l.key_version, gd.name as granted_by,
           case
             when d.revoked_at is not null or l.key_version < v.current_key_version then 'removed'
             when l.granted_by_device is null or l.granted_by_device = l.device_id then 'has'
             when exists (select 1 from public.vault_events e
                           where e.vault_id = v.id and e.device_id = l.device_id
                             and e.created_at >= l.granted_at and e.action <> 'device.added') then 'has'
             else 'sent'
           end as state
      from latest l
      join v on true
      join public.devices d on d.id = l.device_id
      left join public.devices gd on gd.id = l.granted_by_device
     where d.user_id is not null
  ),
  asked as (
    select distinct on (d.id) d.id as device_id, d.name as device_name, d.platform, d.user_id, p.created_at
      from public.pending_device_grants p
      join v on v.id = p.vault_id
      join public.devices d on d.id = p.matched_device_id
     where p.status = 'accepted' and p.expires_at > now() and d.revoked_at is null
       and not exists (select 1 from held h where h.device_id = d.id and h.state <> 'removed')
     order by d.id, p.created_at desc
  )
  select h.device_id, h.device_name, h.platform,
         coalesce(pr.display_name, pr.name, pr.email, 'A teammate'), h.user_id = (select auth.uid()),
         h.state, case when h.state = 'removed' then coalesce(h.revoked_at, h.granted_at) else h.granted_at end,
         h.granted_by, h.key_version
    from held h left join public.profiles pr on pr.id = h.user_id
  union all
  select a.device_id, a.device_name, a.platform,
         coalesce(pr.display_name, pr.name, pr.email, 'A teammate'), a.user_id = (select auth.uid()),
         'asked', a.created_at, null, null
    from asked a left join public.profiles pr on pr.id = a.user_id;
$$;

-- The receiving computer opened its grant: one device.adopted line, once per key version. The caller must own the
-- device and the device must hold a grant on the vault, so nobody can mark someone else's computer as having it.
create or replace function private.vault_adopted(p_vault_id uuid, p_device_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_version integer;
  v_name text;
begin
  select g.key_version, d.name into v_version, v_name
    from public.vault_grants g join public.devices d on d.id = g.device_id
   where g.vault_id = p_vault_id and g.device_id = p_device_id and d.user_id = v_user and d.revoked_at is null
   order by g.key_version desc limit 1;
  if v_version is null then return false; end if;
  if exists (select 1 from public.vault_events e where e.vault_id = p_vault_id and e.device_id = p_device_id
              and e.action = 'device.adopted' and (e.metadata->>'key_version')::integer = v_version) then
    return true;
  end if;
  insert into public.vault_events (vault_id, actor_user_id, actor_email, device_id, action, metadata)
    values (p_vault_id, v_user, (select email from auth.users where id = v_user), p_device_id, 'device.adopted',
            jsonb_build_object('key_version', v_version, 'device', v_name));
  return true;
end;
$$;

create or replace function public.vault_holders(p_vault_id uuid)
returns table (device_id uuid, device_name text, platform text, person text, mine boolean, state text,
               at timestamptz, granted_by text, key_version integer)
language sql stable security invoker set search_path = ''
as $$ select * from private.vault_holders(p_vault_id); $$;

create or replace function public.vault_adopted(p_vault_id uuid, p_device_id uuid)
returns boolean
language sql security invoker set search_path = ''
as $$ select private.vault_adopted(p_vault_id, p_device_id); $$;

revoke all on function private.vault_holders(uuid) from public, anon;
revoke all on function private.vault_adopted(uuid, uuid) from public, anon;
revoke all on function public.vault_holders(uuid) from public, anon;
revoke all on function public.vault_adopted(uuid, uuid) from public, anon;
grant execute on function private.vault_holders(uuid) to authenticated;
grant execute on function private.vault_adopted(uuid, uuid) to authenticated;
grant execute on function public.vault_holders(uuid) to authenticated;
grant execute on function public.vault_adopted(uuid, uuid) to authenticated;
