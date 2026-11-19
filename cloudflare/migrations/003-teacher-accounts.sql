-- Additive only. Keep the original auth_users, sessions and classroom row intact.
-- Separate account/session tables also prevent old deployments authenticating new teachers.
CREATE TABLE IF NOT EXISTS teacher_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  client_salt TEXT NOT NULL,
  verifier_salt TEXT NOT NULL,
  verifier TEXT NOT NULL,
  password_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS teacher_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES teacher_accounts(id),
  password_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS teacher_sessions_expiry ON teacher_sessions(expires_at);
