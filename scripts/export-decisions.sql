-- Run in the old CloudBase PostgreSQL SQL editor. Read-only.
-- Copy only the backup cell for your own account into decisions.json.
-- If account is unknown, confirm this is a single-user database before import.
WITH decisions AS (
  SELECT id::text AS id, trade_date, asset, direction, status, planned_max_loss,
         created_at, updated_at, psychology::jsonb AS p,
         COALESCE(to_jsonb(t)->>'user_id', to_jsonb(t)->>'owner_id',
                  to_jsonb(t)->>'_openid', to_jsonb(t)->>'uid', 'unknown') AS account
  FROM public.trade_records AS t
  WHERE jsonb_typeof(psychology::jsonb->'decisionCheck') = 'object'
    AND (psychology::jsonb->>'recordType') IS DISTINCT FROM 'execution'
    AND (psychology::jsonb->>'positionHistory') IS NULL
    AND (psychology::jsonb->>'orderExecution') IS NULL
    AND (psychology::jsonb->>'journalMetadata') IS NULL
), selected AS (
  SELECT d.*, COALESCE(p #>> '{decisionCheck,action}', '') IN ('add','reduce') AS adjustment
  FROM decisions AS d
), linked AS (
  SELECT d.* FROM selected AS d
  WHERE NOT d.adjustment OR EXISTS (
    SELECT 1 FROM selected AS parent
    WHERE parent.account = d.account AND NOT parent.adjustment
      AND parent.id = (d.p #>> '{decisionCheck,parentTradeId}')
  )
)
SELECT account,
       count(*) FILTER (WHERE NOT adjustment) AS decisions,
       count(*) FILTER (WHERE NOT adjustment AND p #>> '{processReview,outcome}' IS NOT NULL) AS reviewed,
       count(*) FILTER (WHERE NOT adjustment AND p #>> '{processReview,archivedAt}' IS NOT NULL) AS archived,
       count(*) FILTER (WHERE adjustment) AS adjustments,
       jsonb_build_object('trades', jsonb_agg(jsonb_build_object(
         'id', id, 'date', trade_date, 'asset', asset, 'direction', COALESCE(direction, ''),
         'status', CASE WHEN status = 'cancelled' AND p->>'opportunitySkipped' = 'true'
                        THEN 'skipped' ELSE COALESCE(status, 'planned') END,
         'maxRisk', planned_max_loss, 'psychology', p, 'actions', '[]'::jsonb,
         'createdAt', COALESCE(p->>'recordedAt', to_jsonb(created_at) #>> '{}'),
         'updatedAt', COALESCE(updated_at, created_at)
       ) ORDER BY created_at DESC, id))::text AS backup
FROM linked
GROUP BY account;
