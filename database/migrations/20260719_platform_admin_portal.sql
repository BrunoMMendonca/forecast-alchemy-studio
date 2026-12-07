ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS suspension_reason TEXT;

ALTER TABLE user_invitations
  ALTER COLUMN temporary_password_hash DROP NOT NULL;

ALTER TABLE user_invitations
  DROP CONSTRAINT IF EXISTS user_invitations_status_check;

ALTER TABLE user_invitations
  ADD CONSTRAINT user_invitations_status_check
  CHECK (status IN ('pending', 'accepted', 'expired', 'cancelled'));

CREATE TABLE IF NOT EXISTS admin_support_sessions (
  id UUID PRIMARY KEY,
  admin_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 10),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'ended', 'expired')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  write_elevated_until TIMESTAMPTZ,
  write_reason TEXT,
  ended_at TIMESTAMPTZ,
  ended_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (expires_at > started_at)
);

CREATE INDEX IF NOT EXISTS idx_admin_support_sessions_actor
  ON admin_support_sessions(admin_user_id, status, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_support_sessions_company
  ON admin_support_sessions(company_id, status, expires_at DESC);

CREATE TABLE IF NOT EXISTS admin_audit_events (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  support_session_id UUID REFERENCES admin_support_sessions(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  reason TEXT,
  outcome TEXT NOT NULL DEFAULT 'success'
    CHECK (outcome IN ('success', 'denied', 'failed')),
  request_id UUID,
  ip_address INET,
  user_agent TEXT,
  before_values JSONB,
  after_values JSONB,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_events_created
  ON admin_audit_events(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_company
  ON admin_audit_events(company_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_actor
  ON admin_audit_events(actor_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_action
  ON admin_audit_events(action, created_at DESC, id DESC);

ALTER TABLE dataset_import_batches
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS error_summary TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'dataset_import_batches_status_check'
      AND conrelid = 'dataset_import_batches'::regclass
  ) THEN
    ALTER TABLE dataset_import_batches
      ADD CONSTRAINT dataset_import_batches_status_check
      CHECK (status IN ('processing', 'completed', 'failed'));
  END IF;
END
$$;

UPDATE dataset_import_batches
SET completed_at = COALESCE(completed_at, created_at)
WHERE status = 'completed' AND completed_at IS NULL;
