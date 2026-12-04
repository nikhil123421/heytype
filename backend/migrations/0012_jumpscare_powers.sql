-- 0012_jumpscare_powers.sql: add THE_WATCHER and THE_VISITOR to roster constraints and config.

ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_power_check;
ALTER TABLE inventory ADD CONSTRAINT inventory_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH','INVERT_CURSE',
     'THE_WATCHER','THE_VISITOR'));

ALTER TABLE purchases DROP CONSTRAINT IF EXISTS purchases_power_check;
ALTER TABLE purchases ADD CONSTRAINT purchases_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH','INVERT_CURSE',
     'THE_WATCHER','THE_VISITOR','FLIP_CURSE','FOG_OF_FEAR'));

INSERT INTO app_config (key, value) VALUES
    ('price.THE_WATCHER', '350'::jsonb),
    ('duration.THE_WATCHER', '2'::jsonb),
    ('price.THE_VISITOR', '450'::jsonb),
    ('duration.THE_VISITOR', '2'::jsonb)
ON CONFLICT (key) DO NOTHING;
