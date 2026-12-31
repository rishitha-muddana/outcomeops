-- Example publisher contract. Apply only in a development database.
-- Grant a dedicated reader SELECT on the view, not the source tables.
CREATE TABLE outcomeops_feed (
  event jsonb NOT NULL,
  CHECK (jsonb_typeof(event) = 'object')
);
CREATE UNIQUE INDEX outcomeops_day_run ON outcomeops_feed ((event->>'date'),(event#>>'{run,id}'));
CREATE VIEW outcomeops_events AS SELECT event FROM outcomeops_feed
WHERE (event->>'date')::date = (now() AT TIME ZONE 'UTC')::date;
