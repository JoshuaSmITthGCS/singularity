-- Layered quality score: keep the per-signal breakdown next to the number so
-- buyers (and us) can see why an asset scored what it did, and so the worker can
-- cache the expensive signals (mutation run, judge call) between re-scores.
alter table public.assets
  add column if not exists quality_breakdown jsonb;
