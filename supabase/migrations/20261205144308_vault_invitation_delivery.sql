-- Selecting a vault creates a bounded offer. It never changes project access.
alter table public.invitations add column vault_ids uuid[] not null default '{}';

create table private.invitation_vault_deliveries (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.invitations(id) on delete cascade,
  vault_id uuid not null references public.vaults(id) on delete cascade,
  org_id uuid not null,
  repo text not null,
  recipient uuid not null,
  inviter uuid not null,
  device_id uuid references public.devices(id) on delete cascade,
  device_key text,
  unique nulls not distinct (invitation_id, vault_id, device_id),
  foreign key (org_id, repo) references public.org_projects(org_id, repo) on delete cascade,
  foreign key (org_id, inviter) references public.org_memberships(org_id, user_id) on delete cascade,
  foreign key (org_id, recipient) references public.org_memberships(org_id, user_id) on delete cascade,
  check ((device_id is null) = (device_key is null))
);
create index invitation_vault_waiting_device on private.invitation_vault_deliveries(recipient) where device_id is null;
create index invitation_vault_by_device on private.invitation_vault_deliveries(device_id, vault_id);
alter table private.invitation_vault_deliveries enable row level security;

create function private.check_vault_invitation(org uuid, actor uuid, requested_role text, selected uuid[]) returns void
language plpgsql set search_path = '' as $$
declare actor_role text;
begin
  select m.role into actor_role from public.org_memberships m where m.org_id = org and m.user_id = actor for share;
  if actor_role is null or actor_role not in ('owner','admin') or requested_role is null
     or requested_role not in ('owner','admin','member') or (requested_role = 'owner' and actor_role <> 'owner') then
    raise exception 'You cannot assign this workspace role.';
  end if;
  if exists (
    select 1 from unnest(selected) pick(id) where not exists (
      select 1 from public.vaults v join public.org_projects p on p.org_id = v.org_id and lower(p.repo) = lower(v.repo)
       where v.id = pick.id and v.org_id = org and v.grants_closed_at is null and private.can_use_repo(org, v.repo, actor)
    )
  ) then raise exception 'Choose an active shared project vault in this workspace.'; end if;
end $$;

-- Service-only: all three RPCs are one transaction; the app authenticates the actor for each.
create function private.prepare_vault_invitation(p_org_id uuid,p_actor uuid,p_email text,p_role text,p_token text,p_vault_ids uuid[])
returns table(invite_token text, role text, already_pending boolean)
language plpgsql security definer set search_path = '' as $$
declare i public.invitations%rowtype; email text := lower(trim(p_email));
begin
  perform private.check_vault_invitation(p_org_id,p_actor,p_role,p_vault_ids);
  if nullif(email,'') is null or nullif(p_token,'') is null then raise exception 'Missing invite details.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('invite:' || p_org_id::text || ':' || email,0));
  select * into i from public.invitations t where t.org_id = p_org_id and lower(t.invited_email) = email
    and t.accepted_at is null and t.revoked_at is null and t.expires_at > now() order by t.created_at desc limit 1 for update;
  if found then
    perform private.check_vault_invitation(p_org_id,p_actor,i.role,p_vault_ids);
    if p_vault_ids is not null then
      update public.invitations set vault_ids = p_vault_ids, invited_by = p_actor where id = i.id;
    end if;
    return query select i.invite_token, i.role, true;
  else
    insert into public.invitations(org_id,invited_by,invited_email,role,invite_token,vault_ids)
      values(p_org_id,p_actor,email,p_role,p_token,coalesce(p_vault_ids,'{}'));
    return query select p_token,p_role,false;
  end if;
end $$;

-- Snapshot recipient devices once. When there are none, only the first subsequent desktop before
-- expiry can fill the empty slot. Deleting a pinned device cascades the offer, never reopens it.
create function private.pin_invitation_devices(i public.invitations) returns void
language plpgsql set search_path = '' as $$
begin
  if cardinality(i.vault_ids) = 0 or not exists (
    select 1 from auth.users u join public.profiles pr on pr.id = u.id
     where u.id = i.accepted_user_id and u.email_confirmed_at is not null and lower(u.email) = lower(i.invited_email)
       and lower(pr.email) = lower(u.email) and lower(i.accepted_email) = lower(u.email)
  ) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('invite-device:' || i.accepted_user_id::text,0));
  insert into private.invitation_vault_deliveries(invitation_id,vault_id,org_id,repo,recipient,inviter,device_id,device_key)
  select i.id,v.id,i.org_id,p.repo,i.accepted_user_id,i.invited_by,d.id,d.public_key
    from public.vaults v join public.org_projects p on p.org_id = v.org_id and lower(p.repo) = lower(v.repo)
    left join public.devices d on d.user_id = i.accepted_user_id and d.kind = 'desktop' and d.revoked_at is null
   where v.id = any(i.vault_ids) and v.org_id = i.org_id and v.grants_closed_at is null
     and not exists (select 1 from public.vault_grants g where g.vault_id = v.id and g.device_id = d.id and g.key_version = v.current_key_version)
  on conflict do nothing;
end $$;

create function private.pin_first_invited_desktop() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'desktop' and new.user_id is not null and new.revoked_at is null then
    perform pg_advisory_xact_lock(hashtextextended('invite-device:' || new.user_id::text,0));
    update private.invitation_vault_deliveries q set device_id = new.id, device_key = new.public_key
      from public.invitations i where i.id = q.invitation_id and i.revoked_at is null and i.expires_at > now()
        and q.recipient = new.user_id and q.device_id is null;
  end if;
  return new;
end $$;
create trigger pin_first_invited_desktop after insert on public.devices for each row execute function private.pin_first_invited_desktop();

create function private.accept_vault_invitation(p_token text,p_user_id uuid,p_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare i public.invitations%rowtype;
begin
  select * into i from public.invitations t where t.invite_token = p_token and t.accepted_at is null
    and t.revoked_at is null and t.expires_at > now() for update;
  if not found then return false; end if;
  perform private.check_vault_invitation(i.org_id,i.invited_by,i.role,null);
  insert into public.org_memberships(org_id,user_id,role) values(i.org_id,p_user_id,i.role) on conflict do nothing;
  update public.invitations set accepted_at = now(), accepted_user_id = p_user_id, accepted_email = lower(trim(p_email))
    where id = i.id returning * into i;
  perform private.pin_invitation_devices(i);
  return true;
end $$;

create function private.add_vault_invitee(p_org_id uuid,p_actor uuid,p_user_id uuid,p_role text,p_vault_ids uuid[],p_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare i public.invitations%rowtype; normalized_email text := lower(trim(p_email));
begin
  perform private.check_vault_invitation(p_org_id,p_actor,p_role,p_vault_ids);
  perform pg_advisory_xact_lock(hashtextextended('invite:' || p_org_id::text || ':' || normalized_email,0));
  if not exists (select 1 from public.profiles pr where pr.id = p_user_id and lower(pr.email) = normalized_email) then
    raise exception 'The chosen account no longer matches this address.';
  end if;
  update public.invitations t set revoked_at = now() where t.org_id = p_org_id and lower(t.invited_email) = normalized_email
     and t.accepted_at is null and t.revoked_at is null;
  insert into public.org_memberships(org_id,user_id,role) values(p_org_id,p_user_id,p_role) on conflict do nothing;
  if not found then return false; end if;
  if coalesce(cardinality(p_vault_ids),0) > 0 then
    insert into public.invitations(org_id,invited_by,invited_email,role,invite_token,vault_ids,accepted_at,accepted_user_id,accepted_email)
      values(p_org_id,p_actor,normalized_email,p_role,gen_random_uuid()::text,p_vault_ids,now(),p_user_id,normalized_email) returning * into i;
    perform private.pin_invitation_devices(i);
  end if;
  return true;
end $$;

-- The application exposes only these invoker wrappers, with service-only grants below.
create function public.prepare_vault_invitation(p_org_id uuid,p_actor uuid,p_email text,p_role text,p_token text,p_vault_ids uuid[] default null)
returns table(invite_token text, role text, already_pending boolean) language sql security invoker set search_path = '' as $$
  select * from private.prepare_vault_invitation(p_org_id,p_actor,p_email,p_role,p_token,p_vault_ids)
$$;
create function public.accept_vault_invitation(p_token text,p_user_id uuid,p_email text)
returns boolean language sql security invoker set search_path = '' as $$ select private.accept_vault_invitation(p_token,p_user_id,p_email) $$;
create function public.add_vault_invitee(p_org_id uuid,p_actor uuid,p_user_id uuid,p_role text,p_vault_ids uuid[],p_email text)
returns boolean language sql security invoker set search_path = '' as $$ select private.add_vault_invitee(p_org_id,p_actor,p_user_id,p_role,p_vault_ids,p_email) $$;

-- A holder reads eligible work as the signed-in user. Both sender and original inviter must still
-- be workspace admins; the recipient needs current project access, even for a previously accepted invite.
create function private.invitation_vault_gaps(p_from_device uuid)
returns table(delivery_id uuid,vault_id uuid,key_version integer,device_id uuid,public_key text)
language sql stable security definer set search_path = '' as $$
  select q.id, v.id, v.current_key_version, target.id, target.public_key
    from private.invitation_vault_deliveries q
    join public.invitations i on i.id = q.invitation_id and i.org_id = q.org_id
    join public.org_memberships inviter on inviter.org_id = q.org_id and inviter.user_id = i.invited_by
    join public.org_memberships sender on sender.org_id = q.org_id and sender.user_id = auth.uid()
    join public.org_memberships recipient on recipient.org_id = q.org_id and recipient.user_id = q.recipient
    join public.vaults v on v.id = q.vault_id and v.org_id = q.org_id and lower(v.repo) = lower(q.repo)
    join public.devices target on target.id = q.device_id and target.user_id = q.recipient and target.public_key = q.device_key
    join public.devices holder on holder.id = p_from_device and holder.user_id = sender.user_id
    join public.vault_grants hg on hg.device_id = holder.id and hg.vault_id = v.id and hg.key_version = v.current_key_version
   where sender.role in ('admin','owner') and inviter.role in ('admin','owner')
     and i.revoked_at is null and i.accepted_at is not null and i.accepted_user_id = q.recipient and q.vault_id = any(i.vault_ids)
     and i.expires_at > now() and holder.revoked_at is null and target.revoked_at is null and target.kind = 'desktop'
     and v.grants_closed_at is null and private.can_use_repo(q.org_id,q.repo,recipient.user_id)
     and not exists (select 1 from public.vault_grants g where g.device_id = target.id and g.vault_id = v.id and g.key_version = v.current_key_version);
$$;

-- Consume the intent on any grant, including a manual Send that won the race. Revoking the grant
-- afterwards cannot reactivate an old invitation.
create function private.consume_invitation_vault_delivery() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from private.invitation_vault_deliveries q where q.device_id = new.device_id and q.vault_id = new.vault_id;
  return new;
end $$;
create trigger consume_invitation_vault_delivery after insert on public.vault_grants for each row execute function private.consume_invitation_vault_delivery();

create function private.fulfill_invitation_vault(p_delivery_id uuid,p_from_device uuid,p_public_key text,p_key_version integer,p_wrapped_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare item private.invitation_vault_deliveries%rowtype; gap record;
begin
  -- Lock through commit so removals, rotations, a changed fingerprint or a revoked invite cannot
  -- interleave between the last authorization check and the grant. Missing rows fail the gap check.
  select * into item from private.invitation_vault_deliveries where id = p_delivery_id for update;
  if not found then return false; end if;
  perform 1 from public.invitations i join public.org_memberships m on m.org_id = i.org_id
    and m.user_id in (i.invited_by,item.recipient,auth.uid()) where i.id = item.invitation_id for share of i,m;
  perform 1 from public.org_project_members m where m.org_id = item.org_id and m.repo = item.repo and m.user_id = item.recipient for share;
  perform 1 from public.devices d where d.id in (item.device_id,p_from_device) for share;
  perform 1 from public.vaults v join public.vault_grants hg on hg.vault_id = v.id and hg.key_version = v.current_key_version
    where v.id = item.vault_id and hg.device_id = p_from_device for share of v,hg;
  select * into gap from private.invitation_vault_gaps(p_from_device) g where g.delivery_id = item.id;
  if not found or gap.public_key is distinct from p_public_key or gap.key_version is distinct from p_key_version then return false; end if;
  perform private.send_vault_device(gap.vault_id,gap.device_id,p_public_key,p_wrapped_key,p_key_version,p_from_device);
  return true;
end $$;

create function public.invitation_vault_gaps(p_from_device uuid)
returns table(delivery_id uuid,vault_id uuid,key_version integer,device_id uuid,public_key text)
language sql stable security invoker set search_path = '' as $$ select * from private.invitation_vault_gaps(p_from_device) $$;
create function public.fulfill_invitation_vault(p_delivery_id uuid,p_from_device uuid,p_public_key text,p_key_version integer,p_wrapped_key text)
returns boolean language sql security invoker set search_path = '' as $$
  select private.fulfill_invitation_vault(p_delivery_id,p_from_device,p_public_key,p_key_version,p_wrapped_key)
$$;

grant usage on schema private to service_role;
revoke all on function private.check_vault_invitation(uuid,uuid,text,uuid[]), private.pin_invitation_devices(public.invitations),
 private.pin_first_invited_desktop(),private.consume_invitation_vault_delivery() from public,anon,authenticated;
do $$
declare f text; schema_name text;
begin
  foreach schema_name in array array['private','public'] loop
    foreach f in array array['prepare_vault_invitation(uuid,uuid,text,text,text,uuid[])','accept_vault_invitation(text,uuid,text)','add_vault_invitee(uuid,uuid,uuid,text,uuid[],text)'] loop
      execute format('revoke all on function %I.%s from public,anon,authenticated',schema_name,f);
      execute format('grant execute on function %I.%s to service_role',schema_name,f);
    end loop;
    foreach f in array array['invitation_vault_gaps(uuid)','fulfill_invitation_vault(uuid,uuid,text,integer,text)'] loop
      execute format('revoke all on function %I.%s from public,anon',schema_name,f);
      execute format('grant execute on function %I.%s to authenticated',schema_name,f);
    end loop;
  end loop;
end $$;
