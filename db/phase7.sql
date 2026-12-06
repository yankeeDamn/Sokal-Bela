-- Phase 7: password reset. Additive and safe to run twice.
-- Run AFTER db/phase3.sql. Test on a Neon branch first. Nothing here deletes data.
BEGIN;

-- Only a SHA-256 hash of each reset token is stored, never the token itself.
CREATE TABLE IF NOT EXISTS password_resets (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  source VARCHAR(10) NOT NULL CHECK (source IN ('email','admin')),
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, created_at DESC);

-- One more sign-in log event, used to throttle reset requests per phone.
ALTER TABLE auth_logs DROP CONSTRAINT IF EXISTS auth_logs_event_check;
ALTER TABLE auth_logs ADD CONSTRAINT auth_logs_event_check CHECK (event IN
  ('signup','login_success','login_failed','login_blocked','logout','password_changed','admin_action','reset_requested'));

COMMIT;
