-- 0001_init.sql: initial HEYTYPE schema (PostgreSQL 15 / Supabase).
-- Applied once by the migration runner, which tracks applied files.

-- players: one row per registered guest identity (Req 1, 2)
CREATE TABLE players (
    player_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username        TEXT NOT NULL,
    -- maintained by the database so case-insensitive uniqueness cannot drift
    username_lower  TEXT GENERATED ALWAYS AS (lower(username)) STORED,
    token_hash      TEXT NOT NULL,                  -- hash only, never the raw token (Req 1.6)
    coin_balance    BIGINT NOT NULL DEFAULT 0 CHECK (coin_balance >= 0),  -- Req 2.4
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT players_username_format CHECK (username ~ '^[A-Za-z0-9_]{3,16}$'),
    CONSTRAINT players_username_lower_unique UNIQUE (username_lower),
    CONSTRAINT players_token_hash_unique UNIQUE (token_hash)
);

-- inventory: one row per (player, power) (Req 15, 29)
CREATE TABLE inventory (
    player_id   UUID NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    power       TEXT NOT NULL CHECK (power IN ('FLIP_CURSE','DOUBLE_TAP_CURSE','FOG_OF_FEAR','PHANTOM_FINGERS')),
    charges     INTEGER NOT NULL DEFAULT 0 CHECK (charges >= 0 AND charges <= 99),  -- Req 2.4, 28.6
    PRIMARY KEY (player_id, power)
);

-- transaction_ledger: append-only audit trail (Req 2.5, 25.9, 28.2)
CREATE TABLE transaction_ledger (
    entry_id         BIGSERIAL PRIMARY KEY,
    player_id        UUID NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    reference_key    TEXT NOT NULL UNIQUE,          -- Req 26.4, 34.7
    entry_type       TEXT NOT NULL CHECK (entry_type IN ('starting_balance','reward','purchase')),
    direction        TEXT NOT NULL CHECK (direction IN ('credit','debit')),
    requested_amount INTEGER NOT NULL CHECK (requested_amount >= 0),
    granted_amount   INTEGER NOT NULL CHECK (granted_amount >= 0),
    capped           BOOLEAN NOT NULL DEFAULT false,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ledger_player_created ON transaction_ledger (player_id, created_at);

-- purchases: idempotency record for shop buys (Req 28, 34.7)
CREATE TABLE purchases (
    player_id    UUID NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    purchase_id  TEXT NOT NULL CHECK (purchase_id ~ '^[A-Za-z0-9_-]{16,64}$'),
    power        TEXT NOT NULL CHECK (power IN ('FLIP_CURSE','DOUBLE_TAP_CURSE','FOG_OF_FEAR','PHANTOM_FINGERS')),
    quantity     INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
    total_cost   INTEGER NOT NULL CHECK (total_cost >= 0),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (player_id, purchase_id)
);

-- matches: one row per closed Match, written at closure (Req 26)
CREATE TABLE matches (
    match_id         UUID PRIMARY KEY,
    room_code        TEXT NOT NULL,
    passage_id       TEXT NOT NULL,
    winner_id        UUID REFERENCES players(player_id),
    started_at       TIMESTAMPTZ NOT NULL,
    closed_at        TIMESTAMPTZ NOT NULL,
    payment_status   TEXT NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID','PAID')),
    payment_attempts INTEGER NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_matches_unpaid ON matches (payment_status) WHERE payment_status = 'UNPAID';

-- match_players: one row per player per match (Req 9, 30)
CREATE TABLE match_players (
    match_id               UUID NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
    player_id              UUID NOT NULL REFERENCES players(player_id),
    rank                   INTEGER NOT NULL,
    result                 TEXT NOT NULL CHECK (result IN ('FINISHED','DNF')),
    wpm                    NUMERIC(6,1),
    accuracy               NUMERIC(5,1),
    peak_progress          NUMERIC(5,2) NOT NULL,
    elapsed_typing_seconds NUMERIC(8,3),
    coins_granted          INTEGER NOT NULL DEFAULT 0,
    is_winner              BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (match_id, player_id)
);
CREATE INDEX idx_match_players_player ON match_players (player_id, match_id);

-- passages: seeded Passage_Library (Req 8)
CREATE TABLE passages (
    passage_id   TEXT PRIMARY KEY,
    text         TEXT NOT NULL CHECK (char_length(text) BETWEEN 150 AND 300)
);

-- app_config: tunable Price_Table / Reward_Table values (Req 27)
CREATE TABLE app_config (
    key          TEXT PRIMARY KEY,
    value        JSONB NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Row Level Security: enabled on every table, no policies for anon/authenticated (Req 34.3, 34.4).
-- Only the backend's privileged connection (which bypasses RLS) can read or write.
ALTER TABLE players            ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory          ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchases          ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches            ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_players      ENABLE ROW LEVEL SECURITY;
ALTER TABLE passages           ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_config         ENABLE ROW LEVEL SECURITY;

-- Defence in depth: also revoke table privileges from the Supabase client roles.
-- Guarded so the migration still applies on plain PostgreSQL where these roles do not exist.
DO $$
DECLARE
    r TEXT;
BEGIN
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('REVOKE ALL ON TABLE players, inventory, transaction_ledger, purchases, matches, match_players, passages, app_config FROM %I', r);
            EXECUTE format('REVOKE ALL ON SEQUENCE transaction_ledger_entry_id_seq FROM %I', r);
        END IF;
    END LOOP;
END
$$;
