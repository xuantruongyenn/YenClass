-- Daily reminder Web Push subscriptions (one row per teacher device endpoint).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  auth_source TEXT NOT NULL DEFAULT 'legacy',
  book_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  remind_time TEXT NOT NULL DEFAULT '21:30',
  only_when_pending INTEGER NOT NULL DEFAULT 1,
  last_sent_date TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_schedule ON push_subscriptions (enabled, remind_time);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id, auth_source);
