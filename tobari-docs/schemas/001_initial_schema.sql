-- ============================================================================
-- 帳 - tobari | Turso (libSQL / SQLite) Initial Migration
-- Zero-Retention Policy:
--   NO screenshots, NO message contents, and NO AI outputs are ever stored.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Users (authenticated accounts only; guests are not stored here)
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,                              -- UUIDv7
    auth_provider TEXT NOT NULL,                      -- 'apple' | 'google' | 'passkey' | 'email'
    provider_subject TEXT NOT NULL,                   -- External immutable subject ID
    display_name TEXT,                                -- Optional short name for status sharing
    plan_tier TEXT NOT NULL DEFAULT 'free'
        CHECK (plan_tier IN ('free', 'plus')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (auth_provider, provider_subject)
);

-- 2. Subscriptions (synced from Stripe / RevenueCat webhooks)
CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,                              -- UUIDv7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    billing_provider TEXT NOT NULL
        CHECK (billing_provider IN ('stripe', 'app_store', 'play_store')),
    external_customer_id TEXT,
    external_subscription_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL
        CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'expired')),
    current_period_end TEXT NOT NULL,                 -- ISO-8601 UTC
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id
    ON subscriptions(user_id);

-- 3. Usage Quotas (rate limit & fair-use counters; stores counts only)
CREATE TABLE IF NOT EXISTS usage_quotas (
    subject_key TEXT NOT NULL,                        -- 'user:<uuid>' or 'guest:<device_uuid>'
    period_type TEXT NOT NULL
        CHECK (period_type IN ('daily', 'monthly')),
    period_key TEXT NOT NULL,                         -- 'YYYY-MM-DD' or 'YYYY-MM' (JST)
    filter_count INTEGER NOT NULL DEFAULT 0,
    refine_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (subject_key, period_type, period_key)
);

-- 4. Anonymized Guest IP Buckets (salted daily SHA-256 hash only; purge daily)
CREATE TABLE IF NOT EXISTS guest_ip_buckets (
    ip_hash TEXT NOT NULL,
    period_key TEXT NOT NULL,                         -- 'YYYY-MM-DD' (JST)
    request_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (ip_hash, period_key)
);

-- 5. Tobari Status (curtain state & soft status sharing)
CREATE TABLE IF NOT EXISTS tobari_statuses (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    curtain_state TEXT NOT NULL DEFAULT 'open'
        CHECK (curtain_state IN ('open', 'lowered')),
    battery_level INTEGER NOT NULL DEFAULT 3
        CHECK (battery_level BETWEEN 1 AND 5),        -- 1: 休息が必要 〜 5: 余裕あり
    preset_message_code TEXT NOT NULL DEFAULT 'resting'
        CHECK (preset_message_code IN (
            'resting',        -- ただいま帳を下ろしています
            'quiet_night',    -- 今夜は静かに過ごしています
            'focusing',       -- 少し集中しています
            'recharging',     -- 社会的バッテリー充電中です
            'available'       -- 帳は上がっています
        )),
    expected_return_at TEXT,                          -- Optional ISO-8601 UTC
    share_slug TEXT NOT NULL UNIQUE,                  -- 128-bit random URL-safe token
    is_sharing_enabled INTEGER NOT NULL DEFAULT 0
        CHECK (is_sharing_enabled IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_tobari_statuses_share_slug
    ON tobari_statuses(share_slug);

-- 6. Status Followers (trusted contacts saved in '結び' tab & native widgets)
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
