-- Migration number: 0030 	 2026-12-23T13:33:20.131Z
ALTER TABLE telegram_vehicles ADD COLUMN history_grant TEXT;

-- Revoking access discards only a pending correction for this vehicle.
CREATE TRIGGER telegram_history_revoked AFTER UPDATE OF history_grant ON telegram_vehicles
WHEN OLD.history_grant IS NOT NULL AND NEW.history_grant IS NULL
BEGIN
  UPDATE telegram_fuel SET draft=NULL,draft_until=NULL,version=lower(hex(randomblob(16)))
  WHERE user_id=NEW.user_id AND vehicle_id=NEW.vehicle_id
    AND json_extract(draft,'$.correction.grant')=OLD.history_grant;
END;
