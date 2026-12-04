-- 0013_remove_jumpscare_powers.sql: remove THE_WATCHER and THE_VISITOR from active roster.

DELETE FROM inventory WHERE power IN ('THE_WATCHER', 'THE_VISITOR');

ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_power_check;
ALTER TABLE inventory ADD CONSTRAINT inventory_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH','INVERT_CURSE'));

DELETE FROM app_config WHERE key IN
    ('price.THE_WATCHER','duration.THE_WATCHER','price.THE_VISITOR','duration.THE_VISITOR');
