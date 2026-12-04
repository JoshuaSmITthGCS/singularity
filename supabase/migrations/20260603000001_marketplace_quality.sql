-- Expose the quality score and its per-signal breakdown to buyers. The
-- breakdown holds numbers only (signal values and point contributions); no
-- code, tests, or judge rationale. Columns are appended so create or replace
-- view keeps the existing column order.
create or replace view public.marketplace_assets as
select
  a.id,
  a.developer_id,
  a.source_language,
  a.title,
  a.short_description,
  a.long_description,
  a.summary,
  a.tags,
  a.price_cents,
  a.view_count,
  a.procurement_count,
  a.created_at,
  a.quality_score,
  a.quality_breakdown
from public.assets a
where a.status = 'published';
