-- Keychain opens folded into runs (docs/architecture/secrets.md#audit-log). Weft read its own sign-in from the
-- Keychain on every Supabase call, and the 10-minute repeat window in electron/keychain-audit.cjs never held,
-- because each read built a fresh wrapper with an empty window: 365k "opened the Weft sign-in" rows in a month,
-- 209 MB of the free plan's 500. electron/keychain-audit.cjs now shares the window; this folds what's here.
--
-- A run is a row-after-row stretch of the same Keychain open (one Mac, one item, by Weft, ok), with no other line
-- between and no number missing. It becomes its first row with seq_last, the run's last number, and repeat_count,
-- how many opens in all; the rest go. Nothing is lost that Settings → Security needs: every number from seq to
-- seq_last is accounted for, so lib/keychain-audit-view.ts seqGaps() still shows only a line that never arrived,
-- and a run never crosses a missing number, so folding can't hide one. What goes is each open's own time.
--
-- The table stays append-only for everyone signed in (no update or delete policy); only this function, run by
-- pg_cron as the table's owner, folds.

alter table public.keychain_events
  add column seq_last bigint check (seq_last is null or seq_last > seq);

comment on column public.keychain_events.seq_last is
  'On a folded run of Keychain opens: the run''s last seq. repeat_count is then the opens in all.';

-- The runs between p_from and p_to that fold: the row each keeps, its last number, opens in all, and the rows to go.
create or replace function private.keychain_open_folds(p_from timestamptz, p_to timestamptz)
returns table (keep uuid, last_seq bigint, times bigint, drop_ids uuid[])
language sql
stable
set search_path = ''
as $$
  with lines as (
    select id, user_id, device_id, seq, coalesce(seq_last, seq) as last_seq, what, actor,
      (kind = 'keychain' and action = 'open' and outcome = 'ok') as foldable,
      -- A folded row is repeat_count opens, a Mac's count line repeat_count, a first line one.
      case when seq_last is not null or repeat_count > 0 then repeat_count else 1 end as times
    from public.keychain_events
    where occurred_at >= p_from and occurred_at < p_to
  ), flagged as (
    select *,
      case when foldable and coalesce(lag(foldable) over w, false) and lag(what) over w is not distinct from what
        and lag(actor) over w = actor and lag(last_seq) over w = seq - 1 then 0 else 1 end as starts
    from lines
    window w as (partition by user_id, device_id order by seq)
  ), runs as (
    select *, sum(starts) over (partition by user_id, device_id order by seq) as run from flagged
  )
  select (array_agg(id order by seq))[1], max(last_seq), sum(times), (array_agg(id order by seq))[2:]
  from runs
  where foldable
  group by user_id, device_id, run
  having count(*) > 1
$$;

-- Folds the runs between p_from and p_to; returns the rows removed. Running it again over the same span is safe:
-- a folded row folds into the next run like any other.
create or replace function private.compact_keychain_opens(p_from timestamptz, p_to timestamptz)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  removed bigint := 0;
  fold record;
begin
  for fold in select * from private.keychain_open_folds(p_from, p_to) loop
    update public.keychain_events set seq_last = fold.last_seq, repeat_count = fold.times where id = fold.keep;
    delete from public.keychain_events where id = any (fold.drop_ids);
    removed := removed + cardinality(fold.drop_ids);
  end loop;
  return removed;
end;
$$;

revoke all on function private.keychain_open_folds(timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function private.compact_keychain_opens(timestamptz, timestamptz) from public, anon, authenticated;
