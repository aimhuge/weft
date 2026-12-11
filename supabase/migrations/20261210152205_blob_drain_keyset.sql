-- blob_drain_candidates pages by (org_id, sha) instead of largest-first, so a dry run (lib/blob-drain.ts, which
-- removes nothing) can walk every candidate, and the drain moves on past one it had to skip.
drop function if exists public.blob_drain_candidates(int, int);

create or replace function public.blob_drain_candidates(
  max_rows int default 500, keep_days int default 7, after_org uuid default null, after_sha text default null
)
returns table (org_id uuid, sha text, bytes bigint, mirrored_bytes bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select m.org_id, m.sha, coalesce((o.metadata ->> 'size')::bigint, 0), m.bytes
    from storage.objects o
    join public.blob_mirror m
      on m.org_id = (storage.foldername(o.name))[1]::uuid
     and m.sha = split_part(o.name, '/', 2)
   where o.bucket_id = 'weft-blobs'
     and o.name ~ '^[0-9a-f-]{36}/[0-9a-f]{64}$'
     and (after_org is null or (m.org_id, m.sha) > (after_org, coalesce(after_sha, '')))
     and not (
       o.created_at > now() - make_interval(days => keep_days)
       and coalesce(o.metadata ->> 'mimetype', '') !~ '^(video|audio)/'
       and coalesce((o.metadata ->> 'size')::bigint, 0) < 5 * 1024 * 1024
     )
     and not exists (
       select 1 from public.cloud_mini_apps a
        where a.org_id = m.org_id and a.deleted is false and a.page = 'blob:sha256:' || m.sha
     )
   order by m.org_id, m.sha
   limit greatest(1, least(max_rows, 1000));
$$;

revoke all on function public.blob_drain_candidates(int, int, uuid, text) from public, anon, authenticated;
grant execute on function public.blob_drain_candidates(int, int, uuid, text) to service_role;
