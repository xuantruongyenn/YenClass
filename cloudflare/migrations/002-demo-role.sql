-- Apply once to an existing installation. Fresh installs use schema.sql.
ALTER TABLE auth_users ADD COLUMN role TEXT NOT NULL DEFAULT 'owner' CHECK(role IN ('owner','demo'));
