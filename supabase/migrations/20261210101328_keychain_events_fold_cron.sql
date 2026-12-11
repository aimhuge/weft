-- The Keychain audit log's retention (docs/architecture/secrets.md#audit-log): every night pg_cron folds the past
-- week's runs of Keychain opens into one row each (private.compact_keychain_opens, the migration before this one).
-- The span overlaps the night before, so a run that went on past midnight joins up; the last hour is left alone,
-- since a Mac may still be uploading it. Folding instead of deleting keeps every seq accounted for, so Settings →
-- Security never shows a folded open as a line that went missing.
--
-- Once now, over everything already here: the 30k opens left after the December cleanup fold to about 2k rows.

select private.compact_keychain_opens('-infinity', now() - interval '1 hour');

select cron.schedule(
  'fold-keychain-opens',
  '17 3 * * *',
  $$select private.compact_keychain_opens(now() - interval '8 days', now() - interval '1 hour')$$
);
