-- 0004_matchmaking_config.sql: default app_config rows for public matchmaking (Req 42, 27.1).
-- Safe to re-run: ON CONFLICT DO NOTHING. Values are JSON integers.
INSERT INTO app_config (key, value) VALUES
('match_found_delay_seconds', '2'::jsonb),
('matchmaking_event_limit', '10'::jsonb),
('matchmaking_event_window_seconds', '60'::jsonb)
ON CONFLICT (key) DO NOTHING;
