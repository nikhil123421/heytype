-- 0007_power_roster.sql: ten-Power roster, charge conversion, config upsert (Req 45.42-45.44).
-- Idempotent: safe to re-run. The migration runner wraps this file in one transaction
-- together with its schema_migrations record, so no BEGIN/COMMIT here.
-- Apply only after the affected rows are backed up (task 35.3).

-- 1. Convert owned charges 1:1, merging into any existing target row, capped at 99.
INSERT INTO inventory (player_id, power, charges)
SELECT player_id, 'MIRROR_CURSE', LEAST(99, charges)
FROM inventory WHERE power = 'FLIP_CURSE'
ON CONFLICT (player_id, power) DO UPDATE
    SET charges = LEAST(99, inventory.charges + EXCLUDED.charges);
INSERT INTO inventory (player_id, power, charges)
SELECT player_id, 'SHADOW_FLICKER', LEAST(99, charges)
FROM inventory WHERE power = 'FOG_OF_FEAR'
ON CONFLICT (player_id, power) DO UPDATE
    SET charges = LEAST(99, inventory.charges + EXCLUDED.charges);
DELETE FROM inventory WHERE power IN ('FLIP_CURSE', 'FOG_OF_FEAR');

-- 2. Replace the inventory CHECK with the ten-Power roster.
ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_power_check;
ALTER TABLE inventory ADD CONSTRAINT inventory_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH'));

-- 3. Purchases CHECK admits the roster plus the two legacy names so history stays valid.
ALTER TABLE purchases DROP CONSTRAINT IF EXISTS purchases_power_check;
ALTER TABLE purchases ADD CONSTRAINT purchases_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH',
     'FLIP_CURSE','FOG_OF_FEAR'));

-- 4. Upsert roster price/duration keys (EXORCISM is instant: no duration key) and
--    delete the old FLIP_CURSE / FOG_OF_FEAR keys.
INSERT INTO app_config (key, value) VALUES
    ('price.PHANTOM_FINGERS','50'::jsonb),  ('duration.PHANTOM_FINGERS','5'::jsonb),
    ('price.SHADOW_FLICKER','50'::jsonb),   ('duration.SHADOW_FLICKER','6'::jsonb),
    ('price.SUDDEN_SHIFT','50'::jsonb),     ('duration.SUDDEN_SHIFT','7'::jsonb),
    ('price.DOUBLE_TAP_CURSE','75'::jsonb), ('duration.DOUBLE_TAP_CURSE','6'::jsonb),
    ('price.MIRROR_CURSE','75'::jsonb),     ('duration.MIRROR_CURSE','5'::jsonb),
    ('price.BACKSPACE_BAN','75'::jsonb),    ('duration.BACKSPACE_BAN','5'::jsonb),
    ('price.EXORCISM','75'::jsonb),
    ('price.IRON_WILL','75'::jsonb),        ('duration.IRON_WILL','8'::jsonb),
    ('price.BLOOD_TAX','100'::jsonb),       ('duration.BLOOD_TAX','6'::jsonb),
    ('price.ADRENALINE_RUSH','100'::jsonb), ('duration.ADRENALINE_RUSH','5'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
DELETE FROM app_config WHERE key IN
    ('price.FLIP_CURSE','price.FOG_OF_FEAR','duration.FLIP_CURSE','duration.FOG_OF_FEAR');
