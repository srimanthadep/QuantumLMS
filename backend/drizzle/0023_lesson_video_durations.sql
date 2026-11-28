-- Video lessons take their length from the processed video, not from what was typed when the lesson was created.
UPDATE "lms"."lessons" l
SET
  "duration" = CASE
    WHEN a."duration_seconds" < 60 THEN a."duration_seconds" || ' sec'
    WHEN round(a."duration_seconds" / 60.0) < 60 THEN round(a."duration_seconds" / 60.0)::int || ' min'
    ELSE floor(round(a."duration_seconds" / 60.0) / 60)::int || ' hr'
      || CASE WHEN round(a."duration_seconds" / 60.0)::int % 60 > 0 THEN ' ' || (round(a."duration_seconds" / 60.0)::int % 60) || ' min' ELSE '' END
  END,
  "minutes" = greatest(1, ceil(a."duration_seconds" / 60.0)::int)
FROM "lms"."media_assets" a
WHERE a."id" = l."media_asset_id" AND l."type" = 'video' AND a."duration_seconds" IS NOT NULL;
