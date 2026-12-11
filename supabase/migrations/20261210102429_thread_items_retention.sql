-- Synced threads kept for 30 days of quiet (docs/architecture/cloud-sync.md#retention). cloud_thread_items is the
-- cloud copy of each card's thread, for the web board, the phone, share links and worker cards; the Mac keeps every
-- thread of its own in ~/.weft/threads. Kept forever, it was 479 MB of a 500 MB free plan, three quarters of it cards
-- nobody had opened in a month.
--
-- Every night private.trim_idle_threads() drops the rows and cut-out tool outputs of a card that is quiet: no thread
-- item and no card change in 30 days. Never one that's
--   - a worker's card (owner_worker): the desktop board reads a worker card's thread from these rows, not a file;
--   - shared (cloud_shares): its link reads the thread from here.
-- A quiet card that wakes up sends its new items as before; weft.zip then shows the thread from where it woke.
--
-- Growth keeps its history: private.growth_card_item_days takes a deleted item's counts back (a thread truncated and
-- sent again mustn't count twice), so the trim sets weft.thread_retention for its transaction and the trigger leaves
-- the counts alone. The admin per-user calendar's items-per-day, which counts rows live, loses trimmed days' counts;
-- the active days themselves are in user_active_days and stay.

create or replace function private.growth_card_item_days_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Retention, not an edit: the work happened, so the counts stay.
  if current_setting('weft.thread_retention', true) = 'on' then
    return null;
  end if;
  update private.growth_card_item_days d
     set items = greatest(0, d.items - o.items), turns = greatest(0, d.turns - o.turns)
    from (
      select r.org_id, r.card_id, (r.at at time zone 'UTC')::date as day, count(*)::int as items,
             (count(*) filter (where r.kind in ('assistant', 'user')))::int as turns
        from old_rows r
       group by 1, 2, 3
    ) o
   where d.org_id = o.org_id and d.card_id = o.card_id and d.day = o.day;
  return null;
exception when others then
  return null;
end;
$$;

-- The cards that would be trimmed now, with their rows: what a dry run reads and what the trim deletes.
create or replace function private.idle_thread_cards(p_idle interval)
returns table (org_id uuid, card_id text, items bigint)
language sql
stable
set search_path = ''
as $$
  select i.org_id, i.card_id, count(*)
    from public.cloud_thread_items i
    join public.cloud_cards c on c.org_id = i.org_id and c.card_id = i.card_id
   where c.owner_worker is null
     and c.updated_at < now() - p_idle
     and not exists (select 1 from public.cloud_shares s where s.org_id = i.org_id and s.card_id = i.card_id)
   group by i.org_id, i.card_id
  having max(i.at) < now() - p_idle
$$;

-- Trims the quiet cards; returns how many cards, thread rows and tool outputs went.
create or replace function private.trim_idle_threads(p_idle interval default interval '30 days')
returns table (cards bigint, items bigint, outputs bigint)
language plpgsql
set search_path = ''
as $$
declare
  v_cards bigint;
  v_items bigint;
  v_outputs bigint;
begin
  perform set_config('weft.thread_retention', 'on', true);
  create temp table trim_cards on commit drop as select * from private.idle_thread_cards(p_idle);
  select count(*) into v_cards from trim_cards;
  delete from public.cloud_tool_outputs o using trim_cards t where o.org_id = t.org_id and o.card_id = t.card_id;
  get diagnostics v_outputs = row_count;
  delete from public.cloud_thread_items i using trim_cards t where i.org_id = t.org_id and i.card_id = t.card_id;
  get diagnostics v_items = row_count;
  perform set_config('weft.thread_retention', 'off', true);
  return query select v_cards, v_items, v_outputs;
end;
$$;

revoke all on function private.idle_thread_cards(interval) from public, anon, authenticated;
revoke all on function private.trim_idle_threads(interval) from public, anon, authenticated;

select cron.schedule('trim-idle-threads', '37 3 * * *', $$select private.trim_idle_threads()$$);
