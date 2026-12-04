-- 0011_invert_curse.sql: add INVERT_CURSE to roster constraints and config defaults.
-- Idempotent and safe to re-run under the migration runner transaction.

ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_power_check;
ALTER TABLE inventory ADD CONSTRAINT inventory_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH','INVERT_CURSE'));

ALTER TABLE purchases DROP CONSTRAINT IF EXISTS purchases_power_check;
ALTER TABLE purchases ADD CONSTRAINT purchases_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH','INVERT_CURSE',
     'FLIP_CURSE','FOG_OF_FEAR'));

INSERT INTO app_config (key, value) VALUES
    ('price.INVERT_CURSE', '150'::jsonb),
    ('duration.INVERT_CURSE', '5'::jsonb)
ON CONFLICT (key) DO NOTHING;
