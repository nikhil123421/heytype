-- 0003_match_player_entitlements.sql
-- Persist the reward entitlements decided at match closure (Req 9.12, 25, 26.1), so
-- payment never re-derives them from the rounded display columns (Req 12.9, 25.4, 25.7).
-- Existing table: RLS state and revokes from 0001 are unchanged.

ALTER TABLE match_players
    ADD COLUMN entitled_rewards TEXT[] NOT NULL DEFAULT '{}'
    CONSTRAINT match_players_entitled_rewards_valid
    CHECK (entitled_rewards <@ ARRAY['participation','win','accuracy_bonus']::text[]);

-- Best-effort backfill for matches closed before this migration, using the default
-- thresholds (25 percent, 95 percent) on the stored rounded values. Only UNPAID
-- matches matter: PAID matches are never recomputed.
UPDATE match_players mp
SET entitled_rewards = array_remove(ARRAY[
        CASE WHEN EXISTS (SELECT 1 FROM match_players f WHERE f.match_id = mp.match_id AND f.result = 'FINISHED') THEN
            CASE WHEN m.winner_id IS NOT NULL
                 THEN (CASE WHEN mp.peak_progress >= 25 THEN 'participation' END)
                 ELSE (CASE WHEN mp.result = 'FINISHED' THEN 'participation' END)
            END
        END,
        CASE WHEN m.winner_id IS NOT NULL AND mp.player_id = m.winner_id THEN 'win' END,
        CASE WHEN m.winner_id IS NOT NULL AND mp.result = 'FINISHED'
                  AND COALESCE(mp.accuracy, 0) >= 95 THEN 'accuracy_bonus' END
    ]::text[], NULL)
FROM matches m
WHERE m.match_id = mp.match_id AND m.payment_status = 'UNPAID';
