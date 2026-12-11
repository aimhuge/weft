-- Blob retention and the retirement of Supabase Storage (docs/architecture/r2.md, "Retention" and "Retiring
-- Supabase storage").
--
-- 1. blob_mirror becomes the catalog of every blob, because Supabase stops holding them: it gains the object's type
--    and its first upload time, filled here from storage.objects for the rows already copied.
-- 2. blob_page_assets: which blobs an HTML page blob names inside its own bytes (`<video src="blob:sha256:…">`).
--    The rows that point at a page don't name its assets, so without this a page's video looks unreferenced.
--    Content-addressed, so a page is read once (lib/blob-retention-scan.ts) and its row never changes. `opaque` is a
--    sealed page the server can't read: its workspace's unreferenced blobs are then never judged.
-- 3. blob_expired: one row per blob the retention sweep removed, with why, so a reader can tell "expired" from
--    "never uploaded" and an audit can say what went.
-- 4. blob_refs(): every blob ref a row holds, with the last time something that shows it was active and whether a
--    share, a mini app, a profile card or an open command pins it. A workspace with sealed thread items answers one
--    row with sha '*' and pinned: the server can't see which blobs those items name, so none of its blobs expire.
-- 5. blob_drain_candidates(): objects still in the Supabase bucket that R2 already holds, for the drain
--    (lib/blob-drain.ts), minus what old desktop builds still read from Supabase directly.
-- Service role only, all of it.

alter table public.blob_mirror
  add column if not exists content_type text,
  add column if not exists created_at timestamptz;

update public.blob_mirror m
   set content_type = coalesce(m.content_type, o.metadata ->> 'mimetype'),
       created_at = coalesce(m.created_at, o.created_at)
  from storage.objects o
 where o.bucket_id = 'weft-blobs'
   and o.name = m.org_id::text || '/' || m.sha
   and (m.content_type is null or m.created_at is null);

create table if not exists public.blob_page_assets (
  org_id uuid not null,
  sha text not null check (sha ~ '^[0-9a-f]{64}$'),
  assets text[] not null default '{}',
  opaque boolean not null default false,
  scanned_at timestamptz not null default now(),
  primary key (org_id, sha)
);
alter table public.blob_page_assets enable row level security;
revoke all on public.blob_page_assets from anon, authenticated;

create table if not exists public.blob_expired (
  org_id uuid not null,
  sha text not null check (sha ~ '^[0-9a-f]{64}$'),
  bytes bigint not null default 0,
  content_type text,
  reason text not null,
  expired_at timestamptz not null default now(),
  primary key (org_id, sha)
);
alter table public.blob_expired enable row level security;
create policy "blob_expired: read as org member" on public.blob_expired
  for select to authenticated
  using (private.is_org_member(org_id));
revoke insert, update, delete on public.blob_expired from anon, authenticated;

create or replace function public.blob_refs()
returns table (org_id uuid, sha text, last_at timestamptz, pinned boolean)
language sql
stable
security definer
set search_path = ''
set statement_timeout = '240s'
as $$
  with shared as (
    select distinct s.org_id, s.card_id from public.cloud_shares s
  ),
  items as (
    select i.org_id, m[1] as sha,
           case when c.deleted is false then greatest(i.at, c.updated_at) else i.at end as last_at,
           (s.card_id is not null) as pinned
      from public.cloud_thread_items i
      left join public.cloud_cards c on c.org_id = i.org_id and c.card_id = i.card_id
      left join shared s on s.org_id = i.org_id and s.card_id = i.card_id
      cross join lateral regexp_matches(i.item::text, 'blob:sha256:([0-9a-f]{64})', 'g') m
     where i.item::text like '%blob:sha256:%'
  ),
  cards as (
    select c.org_id, m[1], c.updated_at, (s.card_id is not null)
      from public.cloud_cards c
      left join shared s on s.org_id = c.org_id and s.card_id = c.card_id
      cross join lateral regexp_matches(c.card::text || coalesce(c.page, '') || coalesce(c.page_thumb, ''), 'blob:sha256:([0-9a-f]{64})', 'g') m
  ),
  apps as (
    select a.org_id, m[1], a.updated_at, true
      from public.cloud_mini_apps a
      cross join lateral regexp_matches(coalesce(a.page, '') || coalesce(a.manifest::text, ''), 'blob:sha256:([0-9a-f]{64})', 'g') m
     where a.deleted is false
    union all
    -- files holds bare shas, preview.of may too: any 64-hex counts, which can only keep more.
    select a.org_id, m[1], a.updated_at, true
      from public.cloud_app_shares a
      cross join lateral regexp_matches(coalesce(a.page, '') || coalesce(a.files::text, '') || coalesce(a.manifest::text, '') || coalesce(a.preview::text, ''), '([0-9a-f]{64})', 'g') m
  ),
  commands as (
    select c.org_id, m[1], c.updated_at, true
      from public.cloud_commands c
      cross join lateral regexp_matches(c.payload::text, '([0-9a-f]{64})', 'g') m
     where c.status in ('pending', 'claimed')
  ),
  sealed as (
    select o.id, '*', now(), true
      from public.orgs o
     where exists (select 1 from public.cloud_thread_items i where i.org_id = o.id and i.item ? '$sealed')
  ),
  everything as (
    select * from items
    union all select * from cards
    union all select * from apps
    union all select * from commands
    union all select * from sealed
  )
  select e.org_id, e.sha, max(e.last_at), bool_or(e.pinned)
    from everything e
   group by e.org_id, e.sha
   order by e.org_id, e.sha;
$$;

-- The bucket's objects that blob_mirror says R2 holds, largest first, except what an old desktop build may still
-- download from Supabase itself: a live mini app's page (lib/blob-store.ts fetchBlob on a second Mac) and small
-- non-media blobs from the last `keep_days` (a worker card's page or attachment opened from an old build).
create or replace function public.blob_drain_candidates(max_rows int default 500, keep_days int default 7)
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
     and not (
       o.created_at > now() - make_interval(days => keep_days)
       and coalesce(o.metadata ->> 'mimetype', '') !~ '^(video|audio)/'
       and coalesce((o.metadata ->> 'size')::bigint, 0) < 5 * 1024 * 1024
     )
     and not exists (
       select 1 from public.cloud_mini_apps a
        where a.org_id = m.org_id and a.deleted is false and a.page = 'blob:sha256:' || m.sha
     )
   order by coalesce((o.metadata ->> 'size')::bigint, 0) desc
   limit greatest(1, least(max_rows, 1000));
$$;

-- Stats: pending is what's in the bucket without a row, counted directly, now that rows outlive their objects.
create or replace function public.blob_mirror_stats()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with mirrored as (
    select count(*)::int as n, coalesce(sum(bytes), 0)::bigint as b, max(mirrored_at) as last from public.blob_mirror
  ),
  bucket as (
    select o.name, coalesce((o.metadata ->> 'size')::bigint, 0) as size,
           exists (
             select 1 from public.blob_mirror m
              where m.org_id::text = split_part(o.name, '/', 1) and m.sha = split_part(o.name, '/', 2)
           ) as copied
      from storage.objects o
     where o.bucket_id = 'weft-blobs' and o.name ~ '^[0-9a-f-]{36}/[0-9a-f]{64}$'
  )
  select jsonb_build_object(
    'mirrored_objects', m.n,
    'mirrored_bytes', m.b,
    'pending_objects', (select count(*) from bucket where not copied),
    'pending_bytes', (select coalesce(sum(size), 0) from bucket where not copied),
    'supabase_objects', (select count(*) from bucket),
    'supabase_bytes', (select coalesce(sum(size), 0) from bucket),
    'expired_objects', (select count(*) from public.blob_expired),
    'last_mirrored', m.last
  )
  from mirrored m;
$$;

revoke all on function public.blob_refs(), public.blob_drain_candidates(int, int), public.blob_mirror_stats() from public, anon, authenticated;
grant execute on function public.blob_refs(), public.blob_drain_candidates(int, int), public.blob_mirror_stats() to service_role;
