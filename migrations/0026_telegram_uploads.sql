-- Unpublished R2 objects survive a Worker interruption until the daily cleanup.
CREATE TABLE telegram_uploads (
  record_id TEXT PRIMARY KEY,
  object_keys TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX telegram_uploads_expiry ON telegram_uploads(expires);
