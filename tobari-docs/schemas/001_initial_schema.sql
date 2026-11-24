-- ============================================================================
-- 帳 - tobari | Turso (libSQL / SQLite) Initial Migration
-- Zero-Retention Policy:
--   NO screenshots, NO message contents, and NO AI outputs are ever stored.
--
-- IMPORTANT (SQLite / libSQL):
--   PRAGMA foreign_keys = ON; applies per database connection, NOT persistently.
--   The Rust backend MUST execute `PRAGMA foreign_keys = ON;` whenever opening
--   or initializing a libSQL/SQLite connection in the pool.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Users (authenticated accounts only; guests are not stored here)
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,                              -- UUIDv7
    auth_provider TEXT NOT NULL
        CHECK (auth_provider IN ('apple', 'google', 'email', 'passkey')),
    provider_subject TEXT NOT NULL,                   -- External immutable subject ID (or email_hash for Magic Link)
    display_name TEXT,                                -- Optional short name for status sharing
    plan_tier TEXT NOT NULL DEFAULT 'free'
        CHECK (plan_tier IN ('free', 'plus')),
    trial_hydrogen_remaining INTEGER NOT NULL DEFAULT 3
        CHECK (trial_hydrogen_remaining BETWEEN 0 AND 3), -- First-registration trial for Stage2 hydrogen
    trial_refine_remaining INTEGER NOT NULL DEFAULT 3
        CHECK (trial_refine_remaining BETWEEN 0 AND 3),   -- First-registration trial for tone refine
    apple_refresh_token_enc TEXT,                     -- Encrypted Sign in with Apple refresh token (for /auth/revoke on DELETE /v1/auth/me)
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (auth_provider, provider_subject)
);

-- 2. Auth Challenges (one-time Magic Link verification tokens; purge expired rows)
CREATE TABLE IF NOT EXISTS auth_challenges (
    id TEXT PRIMARY KEY,                              -- UUIDv7
    email_hash TEXT NOT NULL,                         -- Server-salted HMAC-SHA256 of normalized email
    token_hash TEXT NOT NULL UNIQUE,                  -- SHA-256 of one-time URL token
    expires_at TEXT NOT NULL,                         -- ISO-8601 UTC
    consumed_at TEXT,                                 -- ISO-8601 UTC once verified
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires_at
    ON auth_challenges(expires_at);

-- 3. Refresh Tokens (hashed session refresh tokens; rotatable & revocable)
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id TEXT PRIMARY KEY,                              -- UUIDv7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,                  -- SHA-256 of opaque refresh token
    expires_at TEXT NOT NULL,                         -- ISO-8601 UTC
    revoked_at TEXT,                                  -- ISO-8601 UTC on logout / rotation
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id
    ON refresh_tokens(user_id);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires_at
    ON refresh_tokens(expires_at);

-- 4. Subscriptions (synced from Stripe / RevenueCat webhooks)
CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,                              -- UUIDv7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    billing_provider TEXT NOT NULL
        CHECK (billing_provider IN ('stripe', 'app_store', 'play_store')),
    external_customer_id TEXT,
    external_subscription_id TEXT NOT NULL,
    status TEXT NOT NULL
        CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'expired')),
    current_period_end TEXT NOT NULL,                 -- ISO-8601 UTC
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (billing_provider, external_subscription_id)
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id
    ON subscriptions(user_id);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status
    ON subscriptions(user_id, status, current_period_end);

-- 5. Webhook Events (idempotency log for Stripe / RevenueCat webhooks)
CREATE TABLE IF NOT EXISTS webhook_events (
    billing_provider TEXT NOT NULL
        CHECK (billing_provider IN ('stripe', 'revenuecat')),
    event_id TEXT NOT NULL,
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (billing_provider, event_id)
);

-- 6. Usage Quotas (rate limit & fair-use counters; stores counts only)
CREATE TABLE IF NOT EXISTS usage_quotas (
    subject_key TEXT NOT NULL,                        -- 'user:<uuid>' or 'guest:<device_uuid>'
    period_type TEXT NOT NULL
        CHECK (period_type IN ('daily', 'monthly')),
    period_key TEXT NOT NULL,                         -- 'YYYY-MM-DD' or 'YYYY-MM' (JST)
    filter_count INTEGER NOT NULL DEFAULT 0
        CHECK (filter_count >= 0),
    refine_count INTEGER NOT NULL DEFAULT 0
        CHECK (refine_count >= 0),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (subject_key, period_type, period_key)
);

CREATE INDEX IF NOT EXISTS idx_usage_quotas_period
    ON usage_quotas(period_type, period_key);

-- 7. Anonymized Guest IP Buckets (daily-salted HMAC-SHA256 hash only; purge daily)
CREATE TABLE IF NOT EXISTS guest_ip_buckets (
    ip_hash TEXT NOT NULL,
    period_key TEXT NOT NULL,                         -- 'YYYY-MM-DD' (JST)
    request_count INTEGER NOT NULL DEFAULT 0
        CHECK (request_count >= 0),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (ip_hash, period_key)
);

CREATE INDEX IF NOT EXISTS idx_guest_ip_buckets_period
    ON guest_ip_buckets(period_key);

-- 8. Tobari Status (curtain state & soft status sharing)
-- Note: `share_slug TEXT NOT NULL UNIQUE` automatically creates a unique index
-- in SQLite/libSQL, so no separate redundant index is needed.
CREATE TABLE IF NOT EXISTS tobari_statuses (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    curtain_state TEXT NOT NULL DEFAULT 'open'
        CHECK (curtain_state IN ('open', 'lowered')),
    battery_level INTEGER NOT NULL DEFAULT 3
        CHECK (battery_level BETWEEN 1 AND 5),        -- 1: 新月(休息が必要) 〜 5: 満月(余裕あり)
    preset_message_code TEXT NOT NULL DEFAULT 'resting'
        CHECK (preset_message_code IN (
            'resting',        -- ただいま帳を下ろしています
            'quiet_night',    -- 今夜は静かに過ごしています
            'focusing',       -- 少し集中しています
            'recharging',     -- 社会的バッテリー充電中です
            'available'       -- 帳は上がっています
        )),
    expected_return_at TEXT,                          -- Optional ISO-8601 UTC
    share_slug TEXT NOT NULL UNIQUE,                  -- >=128-bit random URL-safe Base64 token
    is_sharing_enabled INTEGER NOT NULL DEFAULT 0
        CHECK (is_sharing_enabled IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 9. Status Followers (trusted contacts saved in '結び' tab & native widgets)
CREATE TABLE IF NOT EXISTS status_followers (
    id TEXT PRIMARY KEY,                              -- UUIDv7
    follower_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nickname TEXT NOT NULL,                           -- Local label set by follower
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (follower_user_id, target_user_id),
    CHECK (follower_user_id <> target_user_id)
);

CREATE INDEX IF NOT EXISTS idx_status_followers_follower
    ON status_followers(follower_user_id);

CREATE INDEX IF NOT EXISTS idx_status_followers_target
    ON status_followers(target_user_id);
