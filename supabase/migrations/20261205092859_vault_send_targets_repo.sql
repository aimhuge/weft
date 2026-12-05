-- Send to… offers (docs/architecture/teams-vault.md, "Sending a vault to another Mac"): the holder's Mac now tells the
-- user when a Mac can newly get a vault ("Ana joined Weft on MacBook and works on aimhuge/weft"), so the list must only
-- name a teammate who can use the vault's repo, the rule send_vault_device already enforces. Your own Macs always count.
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
    left join public.vaults pv on pv.id = p_vault_id and pv.org_id = p_org_id
   where auth.uid() is not null
     and private.is_org_member(p_org_id)
     and d.revoked_at is null
     and d.kind = 'desktop'
     and (d.user_id = auth.uid() or private.is_org_role(p_org_id, 'admin'))
     and (d.user_id = auth.uid() or pv.repo is null or private.can_use_repo(p_org_id, pv.repo, d.user_id))
     and (p_vault_id is null or not exists (
           select 1 from public.vault_grants g join public.vaults v on v.id = g.vault_id
            where g.vault_id = p_vault_id and v.org_id = p_org_id and g.device_id = d.id and g.key_version = v.current_key_version
         ))
   order by d.user_id = auth.uid() desc, d.last_seen_at desc nulls last;
$$;
