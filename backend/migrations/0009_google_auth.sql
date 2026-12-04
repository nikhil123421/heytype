-- 0009: Google sign-in (Supabase Auth). Idempotent.
-- A registered (saved) player links to a Supabase auth user. NULL for legacy rows.
ALTER TABLE players ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE;
