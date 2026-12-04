-- 0010_match_duration_90s.sql: set default match duration to 90 seconds.
ALTER TABLE matches ALTER COLUMN duration_seconds SET DEFAULT 90;

INSERT INTO app_config (key, value) VALUES
    ('match_duration_seconds', '90'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
