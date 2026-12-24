-- Human-readable reference copy of the current schema shape.
-- NOT the source of truth — migrations/ is. Update this file by hand
-- whenever a migration changes the shape, in the same PR as the migration.
-- `deno task check` fails if the two differ (scripts/check-schema.ts).
-- See specs/001-tenant-session-foundation/data-model.md for the full
-- rationale (including per-table GDPR erasure decisions) behind each table.

CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_users_tenant_id ON users (tenant_id);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  invalidated_at TEXT
);

CREATE INDEX idx_sessions_user_id ON sessions (user_id);
CREATE INDEX idx_sessions_token_hash ON sessions (token_hash);

-- See specs/002-passkey-authentication/data-model.md for GDPR erasure
-- decisions (webauthn_credentials: delete on account erasure, not
-- anonymise, unlike users).

CREATE TABLE webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_webauthn_credentials_user_id ON webauthn_credentials (user_id);

CREATE TABLE webauthn_challenges (
  challenge TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('registration', 'authentication')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);

-- See specs/003-magic-link-authentication/data-model.md for GDPR erasure
-- decisions and the D-004 rationale for keying identity lookups off
-- magic_link_identities rather than users.email.

CREATE TABLE magic_link_identities (
  email TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_magic_link_identities_user_id ON magic_link_identities (user_id);

-- linking_user_id: see specs/005-account-linking-rules/data-model.md — NULL for a normal sign-in
-- request, set to the initiating user's id for an account-linking attempt.
CREATE TABLE magic_link_tokens (
  token TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  linking_user_id TEXT REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX idx_magic_link_tokens_email ON magic_link_tokens (email);

-- See specs/004-google-oidc-authentication/data-model.md for GDPR erasure
-- decisions and the FR-008 rationale for keying oidc_identities by
-- (provider, subject) rather than users.email.

CREATE TABLE oidc_identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (provider, subject)
);

CREATE INDEX idx_oidc_identities_user_id ON oidc_identities (user_id);

-- linking_user_id: see specs/005-account-linking-rules/data-model.md — same role as
-- magic_link_tokens.linking_user_id above, for the OIDC flow's pending-attempt record.
CREATE TABLE oidc_states (
  state TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  linking_user_id TEXT REFERENCES users (id) ON DELETE CASCADE
);

-- See specs/006-vehicle-crud/data-model.md for GDPR erasure decisions (Delete, cascading from
-- tenants — vehicles have no independent retention value once their owning tenant is gone).

CREATE TABLE vehicles (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  make TEXT,
  model TEXT,
  year INTEGER,
  vin TEXT,
  odometer_unit TEXT NOT NULL CHECK (odometer_unit IN ('km', 'mi')),
  -- license_plate to photo_content_type: added by migration 0020 for the LubeLogger import.
  license_plate TEXT,
  purchase_date TEXT,
  purchase_price REAL,
  photo_r2_key TEXT,
  photo_content_type TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_vehicles_tenant_id ON vehicles (tenant_id);

-- See specs/007-service-record-crud/data-model.md for GDPR erasure decisions (Delete, cascading
-- from vehicles) and why R2 attachment objects are never cleaned up by this cascade — every
-- deletion code path must explicitly delete the matching R2 objects itself.

-- duplicate_of_id: see specs/010-semantic-duplicate-detection/data-model.md (constitution D-005)
-- — self-referencing, ON DELETE SET NULL so deleting the referenced record never blocks or
-- cascades into deleting the record that flagged it.

CREATE TABLE service_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  service_date TEXT NOT NULL,
  description TEXT NOT NULL,
  odometer_reading INTEGER,
  cost REAL,
  notes TEXT,
  performed_by TEXT CHECK (performed_by IN ('self', 'shop') OR performed_by IS NULL),
  duplicate_of_id TEXT REFERENCES service_records (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_service_records_vehicle_id ON service_records (vehicle_id);
CREATE INDEX idx_service_records_tenant_id ON service_records (tenant_id);
CREATE INDEX idx_service_records_duplicate_of_id ON service_records (duplicate_of_id);

CREATE TABLE service_record_attachments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  service_record_id TEXT NOT NULL REFERENCES service_records (id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_service_record_attachments_service_record_id
  ON service_record_attachments (service_record_id);

-- See specs/009-fuel-record-crud/data-model.md for GDPR erasure decisions (same shape as
-- service_records above) and why fuel_economy is not a column here — it's computed at read time
-- from odometer deltas between a vehicle's fuel records, never stored (constitution Principle II).

-- duplicate_of_id: see specs/010-semantic-duplicate-detection/data-model.md (constitution D-005).

CREATE TABLE fuel_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  fuel_date TEXT NOT NULL,
  odometer_reading INTEGER NOT NULL,
  volume REAL NOT NULL,
  cost REAL NOT NULL,
  station TEXT,
  notes TEXT,
  duplicate_of_id TEXT REFERENCES fuel_records (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_fuel_records_vehicle_id ON fuel_records (vehicle_id);
CREATE INDEX idx_fuel_records_tenant_id ON fuel_records (tenant_id);
CREATE INDEX idx_fuel_records_duplicate_of_id ON fuel_records (duplicate_of_id);

CREATE TABLE fuel_record_attachments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  fuel_record_id TEXT NOT NULL REFERENCES fuel_records (id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_fuel_record_attachments_fuel_record_id
  ON fuel_record_attachments (fuel_record_id);

-- See specs/011-reminder-rules-cron/data-model.md. cached_status/last_evaluated_at are written
-- only by the Cron-triggered sweep (evaluateAllReminders) and never read by this feature's own
-- API responses, which always recompute status fresh (constitution Principle II).

CREATE TABLE reminder_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  interval_days INTEGER,
  interval_distance INTEGER,
  last_done_date TEXT,
  last_done_odometer INTEGER,
  cached_status TEXT,
  last_evaluated_at TEXT,
  -- last_notified_severity: see specs/012-email-reminder-delivery/data-model.md. Written only by
  -- the same Cron-triggered sweep's email side effect, never by any request handler.
  last_notified_severity TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (interval_days IS NOT NULL OR interval_distance IS NOT NULL)
);

CREATE INDEX idx_reminder_rules_vehicle_id ON reminder_rules (vehicle_id);
CREATE INDEX idx_reminder_rules_tenant_id ON reminder_rules (tenant_id);

-- See specs/023-vehicle-document-records/data-model.md. is_expired is deliberately not a column —
-- computed at read time from expiry_date (constitution Principle II-style derived value).

-- cached_status/last_evaluated_at/last_notified_severity: see
-- specs/024-document-expiry-reminders/data-model.md. Written only by the Cron-triggered sweep
-- (evaluateAllDocumentReminders) and never read by this feature's own API responses, which always
-- recompute status fresh (constitution Principle II) — same posture reminder_rules' equivalent
-- columns already have.

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  expiry_date TEXT,
  notes TEXT,
  cached_status TEXT,
  last_evaluated_at TEXT,
  last_notified_severity TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_documents_vehicle_id ON documents (vehicle_id);
CREATE INDEX idx_documents_tenant_id ON documents (tenant_id);

CREATE TABLE document_attachments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_document_attachments_document_id
  ON document_attachments (document_id);

-- See specs/025-maintenance-planner/data-model.md. No R2/attachment table — plan cards have no
-- attachments (spec.md Assumptions); a completed card converts into a real service_records row,
-- which already supports attachments.

CREATE TABLE plan_cards (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'idea',
  target_date TEXT,
  estimated_cost REAL,
  urgent INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_plan_cards_vehicle_id ON plan_cards (vehicle_id);
CREATE INDEX idx_plan_cards_tenant_id ON plan_cards (tenant_id);

CREATE TABLE fuel_scans (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  chat TEXT UNIQUE,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  odometer REAL,
  volume REAL,
  cost REAL
);

-- See specs/017-api-tokens/data-model.md. Tokens are deleted with their user.

CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('read', 'write')),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE INDEX idx_api_tokens_user_id ON api_tokens (user_id);
CREATE INDEX idx_api_tokens_token_hash ON api_tokens (token_hash);

-- Responses replayed for a repeated Idempotency-Key. The key covers method and path, so reusing an
-- Idempotency-Key on another route never returns the wrong response (migration 0019).

CREATE TABLE write_operations (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, method, path, idempotency_key)
);

-- See specs/022-web-push-reminders/data-model.md.

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (tenant_id, endpoint)
);

-- r2_key, content_type and size stay NULL until the image is uploaded, which happens in a second
-- step after the photo entry is created (migration 0022).

CREATE TABLE vehicle_photos (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('general', 'repair', 'damage', 'parts')),
  caption TEXT,
  photo_date TEXT,
  odometer_reading INTEGER,
  service_record_id TEXT REFERENCES service_records (id) ON DELETE SET NULL,
  r2_key TEXT,
  content_type TEXT,
  size INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_vehicle_photos_vehicle_id ON vehicle_photos (vehicle_id);
CREATE INDEX idx_vehicle_photos_tenant_id ON vehicle_photos (tenant_id);
CREATE INDEX idx_vehicle_photos_service_record_id ON vehicle_photos (service_record_id);

-- The Telegram chat linked to a user and its pending draft. See specs/062-telegram-fuel and
-- specs/063-telegram-service.

CREATE TABLE telegram_fuel (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  chat TEXT UNIQUE,
  challenge TEXT UNIQUE,
  pin TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  expires INTEGER,
  currency TEXT NOT NULL,
  zone TEXT NOT NULL,
  version TEXT NOT NULL,
  draft TEXT,
  draft_until INTEGER,
  photo_window INTEGER DEFAULT 0,
  photos INTEGER DEFAULT 0,
  service_enabled INTEGER NOT NULL DEFAULT 0 CHECK (service_enabled IN (0, 1))
);

CREATE TABLE telegram_deliveries (
  id INTEGER PRIMARY KEY,
  expires INTEGER NOT NULL
);

-- Unpublished R2 objects survive a Worker interruption until the daily cleanup.

CREATE TABLE telegram_uploads (
  record_id TEXT PRIMARY KEY,
  object_keys TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX telegram_uploads_expiry ON telegram_uploads(expires);

-- The vehicles a linked chat can use, and what it may do with each. See
-- specs/065-telegram-vehicles, specs/068-telegram-stats, specs/070-telegram-history and
-- specs/072-telegram-documents.

CREATE TABLE telegram_vehicles (
  user_id TEXT NOT NULL REFERENCES telegram_fuel(user_id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  choice TEXT NOT NULL DEFAULT (lower(hex(randomblob(5)))),
  service_enabled INTEGER NOT NULL DEFAULT 0 CHECK (service_enabled IN (0, 1)),
  stats_enabled INTEGER NOT NULL DEFAULT 0 CHECK (stats_enabled IN (0, 1)),
  history_grant TEXT,
  document_grant TEXT,
  PRIMARY KEY (user_id, vehicle_id),
  UNIQUE (user_id, choice)
);

-- Revoking access discards only a pending correction for this vehicle.
CREATE TRIGGER telegram_history_revoked AFTER UPDATE OF history_grant ON telegram_vehicles
WHEN OLD.history_grant IS NOT NULL AND NEW.history_grant IS NULL
BEGIN
  UPDATE telegram_fuel SET draft=NULL,draft_until=NULL,version=lower(hex(randomblob(16)))
  WHERE user_id=NEW.user_id AND vehicle_id=NEW.vehicle_id
    AND json_extract(draft,'$.correction.grant')=OLD.history_grant;
END;

-- Revoking access discards only a pending document for this vehicle.
CREATE TRIGGER telegram_documents_revoked AFTER UPDATE OF document_grant ON telegram_vehicles
WHEN OLD.document_grant IS NOT NULL AND NEW.document_grant IS NULL
BEGIN
  UPDATE telegram_fuel SET draft=NULL,draft_until=NULL,version=lower(hex(randomblob(16)))
  WHERE user_id=NEW.user_id AND vehicle_id=NEW.vehicle_id
    AND json_extract(draft,'$.document.grant')=OLD.document_grant;
END;

-- See specs/066-telegram-reminders.

CREATE TABLE telegram_reminders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  address TEXT,
  language TEXT CHECK(language IN ('ru','en')),
  UNIQUE(user_id, vehicle_id),
  FOREIGN KEY(user_id,vehicle_id) REFERENCES telegram_vehicles(user_id,vehicle_id) ON DELETE CASCADE
);

CREATE INDEX telegram_reminders_vehicle ON telegram_reminders(vehicle_id);

CREATE TABLE telegram_reminder_delivery (
  subscription_id TEXT NOT NULL REFERENCES telegram_reminders(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL REFERENCES reminder_rules(id) ON DELETE CASCADE,
  sent INTEGER NOT NULL DEFAULT 0,
  claim TEXT,
  retry_after INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(subscription_id,rule_id)
);

CREATE INDEX telegram_reminder_rule ON telegram_reminder_delivery(rule_id);

-- A rule that was done, or is on track again, can notify again.
CREATE TRIGGER telegram_reminder_reset AFTER UPDATE ON reminder_rules
WHEN NEW.last_done_date IS NOT OLD.last_done_date
  OR NEW.last_done_odometer IS NOT OLD.last_done_odometer
  OR (NEW.cached_status='on_track' AND OLD.cached_status IS NOT 'on_track')
BEGIN
  DELETE FROM telegram_reminder_delivery WHERE rule_id=NEW.id;
END;
