-- Migration number: 0031 	 2026-12-24
ALTER TABLE telegram_vehicles ADD COLUMN document_grant TEXT;

-- Revoking access discards only a pending document for this vehicle.
CREATE TRIGGER telegram_documents_revoked AFTER UPDATE OF document_grant ON telegram_vehicles
WHEN OLD.document_grant IS NOT NULL AND NEW.document_grant IS NULL
BEGIN
  UPDATE telegram_fuel SET draft=NULL,draft_until=NULL,version=lower(hex(randomblob(16)))
  WHERE user_id=NEW.user_id AND vehicle_id=NEW.vehicle_id
    AND json_extract(draft,'$.document.grant')=OLD.document_grant;
END;
