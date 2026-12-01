-- Readable views over simulated runs. Applied by the simulator to the sim database only.
-- Timestamps are stored as UTC; each run says which time zone to show them in.

CREATE OR REPLACE VIEW sim_events AS
SELECT
    v."date",
    v."person",
    v."dayType"   AS day_type,
    v."visitNo"   AS visit_no,
    v."scenarios",
    ((n."clientTs" AT TIME ZONE 'UTC') AT TIME ZONE v."tz")::time(3) AS local_time,
    n."type",
    n."action",
    n."fromRoute" AS from_route,
    n."toRoute"   AS to_route,
    n."trigger",
    n."cacheState" AS cache_state,
    n."page",
    n."detail",
    n."sessionId" AS session_id,
    v."runId"     AS run_id,
    n."clientTs"  AS utc_time
FROM "NavEvent" n
JOIN "SimVisit" v
  ON v."sessionId" = n."sessionId"
 AND n."clientTs" BETWEEN v."startedAt" AND v."endedAt";

CREATE OR REPLACE VIEW sim_days AS
SELECT
    v."date",
    v."person",
    v."dayType"                          AS day_type,
    round(max(v."activityLevel")::numeric, 2) AS activity_level,
    count(*)                             AS visits,
    count(DISTINCT v."sessionId")        AS session_ids,
    sum(v."events")                      AS events,
    round((sum(extract(epoch FROM (v."endedAt" - v."startedAt"))) / 60)::numeric, 1) AS minutes,
    string_agg(v."scenarios", ', ' ORDER BY v."visitNo") AS scenarios,
    v."runId"                            AS run_id
FROM "SimVisit" v
GROUP BY v."runId", v."date", v."person", v."dayType";
