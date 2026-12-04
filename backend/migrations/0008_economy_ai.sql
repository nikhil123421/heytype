-- 0008_economy_ai.sql: multiplayer economy rebalance + vs-AI mode.
-- Idempotent: safe to re-run. The migration runner wraps this file in one transaction
-- together with its schema_migrations record, so no BEGIN/COMMIT here.
-- Existing players keep their balance (no top-up to the new starting balance).

-- 1. Match mode and AI difficulty (existing rows are multiplayer).
ALTER TABLE matches ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'MULTIPLAYER';
ALTER TABLE matches ADD COLUMN IF NOT EXISTS ai_difficulty TEXT NULL;
ALTER TABLE matches DROP CONSTRAINT IF EXISTS matches_mode_check;
ALTER TABLE matches ADD CONSTRAINT matches_mode_check CHECK (mode IN ('MULTIPLAYER','AI'));
ALTER TABLE matches DROP CONSTRAINT IF EXISTS matches_ai_difficulty_check;
ALTER TABLE matches ADD CONSTRAINT matches_ai_difficulty_check
    CHECK (ai_difficulty IS NULL OR ai_difficulty IN ('EASY','MEDIUM','HARD'));

-- 2. Price and reward keys (the database overrides the defaults in app/config.py).
INSERT INTO app_config (key, value) VALUES
    ('price.PHANTOM_FINGERS','100'::jsonb),
    ('price.SHADOW_FLICKER','100'::jsonb),
    ('price.SUDDEN_SHIFT','100'::jsonb),
    ('price.DOUBLE_TAP_CURSE','150'::jsonb),
    ('price.MIRROR_CURSE','150'::jsonb),
    ('price.BACKSPACE_BAN','150'::jsonb),
    ('price.EXORCISM','150'::jsonb),
    ('price.IRON_WILL','150'::jsonb),
    ('price.BLOOD_TAX','200'::jsonb),
    ('price.ADRENALINE_RUSH','200'::jsonb),
    ('reward.starting_balance','300'::jsonb),
    ('reward.participation','40'::jsonb),
    ('reward.win','120'::jsonb),
    ('reward.accuracy_bonus','40'::jsonb),
    ('reward.cap','600'::jsonb),
    ('reward.ai.EASY.participation','3'::jsonb),
    ('reward.ai.EASY.win','8'::jsonb),
    ('reward.ai.EASY.accuracy_bonus','3'::jsonb),
    ('reward.ai.MEDIUM.participation','5'::jsonb),
    ('reward.ai.MEDIUM.win','15'::jsonb),
    ('reward.ai.MEDIUM.accuracy_bonus','5'::jsonb),
    ('reward.ai.HARD.participation','8'::jsonb),
    ('reward.ai.HARD.win','25'::jsonb),
    ('reward.ai.HARD.accuracy_bonus','8'::jsonb),
    ('reward.ai_cap','75'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
