-- Account recovery key (hashed) and optional teacher email for password reset & login.
CREATE TABLE IF NOT EXISTS account_recovery (
  user_id TEXT NOT NULL,
  auth_source TEXT NOT NULL CHECK(auth_source IN ('legacy','teacher')),
  email TEXT,
  recovery_salt TEXT NOT NULL,
  recovery_verifier TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, auth_source)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_account_recovery_email
  ON account_recovery (lower(email))
  WHERE email IS NOT NULL AND email != '';
