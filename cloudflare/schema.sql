CREATE TABLE IF NOT EXISTS app_state (
  id TEXT PRIMARY KEY NOT NULL,
  data TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'owner' CHECK(role IN ('owner','demo')),
  email TEXT NOT NULL UNIQUE,
  client_salt TEXT NOT NULL,
  verifier_salt TEXT NOT NULL,
  verifier TEXT NOT NULL,
  password_version INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES auth_users(id),
  password_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions(expires_at);
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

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

-- Additive normalized storage. Legacy app_state rows remain intact for verified migration.
CREATE TABLE IF NOT EXISTS classroom_books (
 id TEXT PRIMARY KEY NOT NULL,
 revision INTEGER NOT NULL,
 updated_at TEXT NOT NULL,
 root_json TEXT NOT NULL CHECK(json_valid(root_json)),
 ready INTEGER NOT NULL DEFAULT 1 CHECK(ready IN (0,1)),
 commit_id TEXT NOT NULL DEFAULT '',
 expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS classroom_books_expiry ON classroom_books(expires_at) WHERE expires_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS book_cache (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 collection TEXT NOT NULL,
 lower_id TEXT NOT NULL,
 upper_id TEXT,
 data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(book_id,collection,lower_id)
);
CREATE TABLE IF NOT EXISTS book_writes (
 id TEXT PRIMARY KEY NOT NULL,
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 base_revision INTEGER NOT NULL,
 root_json TEXT NOT NULL CHECK(json_valid(root_json)),
 part_count INTEGER NOT NULL,
 sealed INTEGER NOT NULL DEFAULT 0,
 committed_revision INTEGER,
 committed_at TEXT,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS book_writes_expiry ON book_writes(expires_at);
CREATE TABLE IF NOT EXISTS book_write_parts (
 write_id TEXT NOT NULL REFERENCES book_writes(id) ON DELETE CASCADE,
 part INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 PRIMARY KEY(write_id,part)
);
CREATE TABLE IF NOT EXISTS legacy_book_snapshots (
 book_id TEXT NOT NULL,
 revision INTEGER NOT NULL,
 data TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 captured_at TEXT NOT NULL,
 PRIMARY KEY(book_id,revision)
);
CREATE TABLE IF NOT EXISTS classes (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 name GENERATED ALWAYS AS (json_extract(data,'$.name')) VIRTUAL,
 rate GENERATED ALWAYS AS (json_extract(data,'$.rate')) VIRTUAL,
 PRIMARY KEY(book_id,id)
);
CREATE TABLE IF NOT EXISTS students (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 name GENERATED ALWAYS AS (json_extract(data,'$.name')) VIRTUAL,
 class_id GENERATED ALWAYS AS (json_extract(data,'$.classId')) VIRTUAL,
 parent_name GENERATED ALWAYS AS (json_extract(data,'$.parentName')) VIRTUAL,
 phone GENERATED ALWAYS AS (json_extract(data,'$.phone')) VIRTUAL,
 PRIMARY KEY(book_id,id)
);
CREATE TABLE IF NOT EXISTS lesson_sessions (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 class_id GENERATED ALWAYS AS (json_extract(data,'$.classId')) VIRTUAL,
 date GENERATED ALWAYS AS (json_extract(data,'$.date')) VIRTUAL,
 original_date GENERATED ALWAYS AS (json_extract(data,'$.originalDate')) VIRTUAL,
 status GENERATED ALWAYS AS (json_extract(data,'$.status')) VIRTUAL,
 plan_id GENERATED ALWAYS AS (json_extract(data,'$.planId')) VIRTUAL,
 kind GENERATED ALWAYS AS (coalesce(json_extract(data,'$.kind'),'regular')) VIRTUAL,
 PRIMARY KEY(book_id,id)
);
CREATE TABLE IF NOT EXISTS supplementary_plans (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 class_id GENERATED ALWAYS AS (json_extract(data,'$.classId')) VIRTUAL,
 title GENERATED ALWAYS AS (json_extract(data,'$.title')) VIRTUAL,
 mode GENERATED ALWAYS AS (json_extract(data,'$.mode')) VIRTUAL,
 PRIMARY KEY(book_id,id)
);
CREATE TABLE IF NOT EXISTS invoices (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 student_id GENERATED ALWAYS AS (json_extract(data,'$.studentId')) VIRTUAL,
 month GENERATED ALWAYS AS (json_extract(data,'$.month')) VIRTUAL,
 total GENERATED ALWAYS AS (json_extract(data,'$.total')) VIRTUAL,
 notified_at GENERATED ALWAYS AS (json_extract(data,'$.notifiedAt')) VIRTUAL,
 PRIMARY KEY(book_id,id)
);
CREATE TABLE IF NOT EXISTS attendance (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 parent_id TEXT NOT NULL,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 student_id GENERATED ALWAYS AS (id) VIRTUAL,
 status GENERATED ALWAYS AS (json_extract(data,'$.status')) VIRTUAL,
 rate GENERATED ALWAYS AS (json_extract(data,'$.rate')) VIRTUAL,
 submitted GENERATED ALWAYS AS (json_extract(data,'$.submitted')) VIRTUAL,
 reviewed GENERATED ALWAYS AS (json_extract(data,'$.reviewed')) VIRTUAL,
 note GENERATED ALWAYS AS (json_extract(data,'$.note')) VIRTUAL,
 PRIMARY KEY(book_id,parent_id,id),
 FOREIGN KEY(book_id,parent_id) REFERENCES lesson_sessions(book_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS makeups (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 parent_id TEXT NOT NULL,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 student_id GENERATED ALWAYS AS (json_extract(data,'$.studentId')) VIRTUAL,
 source_session_id GENERATED ALWAYS AS (json_extract(data,'$.sourceSessionId')) VIRTUAL,
 PRIMARY KEY(book_id,parent_id,id),
 FOREIGN KEY(book_id,parent_id) REFERENCES lesson_sessions(book_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS session_extras (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 parent_id TEXT NOT NULL,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 student_id GENERATED ALWAYS AS (json_extract(data,'$.studentId')) VIRTUAL,
 rate GENERATED ALWAYS AS (json_extract(data,'$.rate')) VIRTUAL,
 plan_id GENERATED ALWAYS AS (json_extract(data,'$.planId')) VIRTUAL,
 PRIMARY KEY(book_id,parent_id,id),
 FOREIGN KEY(book_id,parent_id) REFERENCES lesson_sessions(book_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS plan_students (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 parent_id TEXT NOT NULL,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 student_id GENERATED ALWAYS AS (json_extract(data,'$.studentId')) VIRTUAL,
 rate GENERATED ALWAYS AS (json_extract(data,'$.rate')) VIRTUAL,
 PRIMARY KEY(book_id,parent_id,id),
 FOREIGN KEY(book_id,parent_id) REFERENCES supplementary_plans(book_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS invoice_items (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 parent_id TEXT NOT NULL,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 session_id GENERATED ALWAYS AS (json_extract(data,'$.sessionId')) VIRTUAL,
 label GENERATED ALWAYS AS (json_extract(data,'$.label')) VIRTUAL,
 amount GENERATED ALWAYS AS (json_extract(data,'$.amount')) VIRTUAL,
 date GENERATED ALWAYS AS (json_extract(data,'$.date')) VIRTUAL,
 PRIMARY KEY(book_id,parent_id,id),
 FOREIGN KEY(book_id,parent_id) REFERENCES invoices(book_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS payments (
 book_id TEXT NOT NULL REFERENCES classroom_books(id) ON DELETE CASCADE,
 parent_id TEXT NOT NULL,
 id TEXT NOT NULL,
 position INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 amount GENERATED ALWAYS AS (json_extract(data,'$.amount')) VIRTUAL,
 date GENERATED ALWAYS AS (json_extract(data,'$.date')) VIRTUAL,
 note GENERATED ALWAYS AS (json_extract(data,'$.note')) VIRTUAL,
 PRIMARY KEY(book_id,parent_id,id),
 FOREIGN KEY(book_id,parent_id) REFERENCES invoices(book_id,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS students_by_class ON students(book_id,class_id);
CREATE INDEX IF NOT EXISTS sessions_by_date ON lesson_sessions(book_id,date);
CREATE INDEX IF NOT EXISTS sessions_by_class ON lesson_sessions(book_id,class_id,date);
CREATE INDEX IF NOT EXISTS attendance_by_student ON attendance(book_id,student_id);
CREATE UNIQUE INDEX IF NOT EXISTS regular_session_original ON lesson_sessions(book_id,class_id,original_date) WHERE kind='regular';
CREATE UNIQUE INDEX IF NOT EXISTS plan_session_original ON lesson_sessions(book_id,plan_id,original_date) WHERE plan_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS makeup_source_student ON makeups(book_id,source_session_id,student_id);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_student_month ON invoices(book_id,student_id,month);
CREATE INDEX IF NOT EXISTS invoice_items_by_session ON invoice_items(book_id,session_id);
-- Older deployment URLs cannot overwrite the frozen snapshot after a book is migrated.
CREATE TRIGGER IF NOT EXISTS freeze_migrated_state_update BEFORE UPDATE ON app_state
WHEN EXISTS(SELECT 1 FROM classroom_books WHERE id=OLD.id AND ready=1)
BEGIN SELECT RAISE(ABORT,'book_migrated_refresh_required'); END;
CREATE TRIGGER IF NOT EXISTS freeze_migrated_state_delete BEFORE DELETE ON app_state
WHEN EXISTS(SELECT 1 FROM classroom_books WHERE id=OLD.id AND ready=1)
BEGIN SELECT RAISE(ABORT,'book_migrated_refresh_required'); END;
CREATE TRIGGER IF NOT EXISTS freeze_migrated_state_insert BEFORE INSERT ON app_state
WHEN EXISTS(SELECT 1 FROM classroom_books WHERE id=NEW.id AND ready=1)
BEGIN SELECT RAISE(ABORT,'book_migrated_refresh_required'); END;
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  auth_source TEXT NOT NULL DEFAULT 'legacy',
  book_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  daily_reminder INTEGER NOT NULL DEFAULT 1,
  remind_time TEXT NOT NULL DEFAULT '21:30',
  only_when_pending INTEGER NOT NULL DEFAULT 1,
  class_reminder INTEGER NOT NULL DEFAULT 1,
  class_lead_minutes INTEGER NOT NULL DEFAULT 30,
  tuition_reminder INTEGER NOT NULL DEFAULT 1,
  tuition_day INTEGER NOT NULL DEFAULT 28,
  last_sent_date TEXT,
  last_class_sent_key TEXT,
  last_tuition_sent_month TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_schedule ON push_subscriptions (enabled, remind_time);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id, auth_source);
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_account_recovery_email ON account_recovery (lower(email)) WHERE email IS NOT NULL AND email != '';
