-- 0005_timed_matches.sql: columns for fixed-duration (timed) matches (Req 43).
-- Idempotent: safe to re-run on a database that already has these columns.

ALTER TABLE matches ADD COLUMN IF NOT EXISTS duration_seconds INTEGER NOT NULL DEFAULT 120;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS passage_ids TEXT[];
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS correct_chars INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'matches_duration_seconds_positive'
          AND conrelid = 'matches'::regclass
    ) THEN
        ALTER TABLE matches
            ADD CONSTRAINT matches_duration_seconds_positive CHECK (duration_seconds > 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'match_players_correct_chars_nonnegative'
          AND conrelid = 'match_players'::regclass
    ) THEN
        ALTER TABLE match_players
            ADD CONSTRAINT match_players_correct_chars_nonnegative CHECK (correct_chars >= 0);
    END IF;
END
$$;
