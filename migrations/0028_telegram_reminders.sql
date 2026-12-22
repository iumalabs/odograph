-- Migration number: 0028 	 2026-12-22T07:28:23.708Z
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

CREATE TRIGGER telegram_reminder_reset AFTER UPDATE ON reminder_rules
WHEN NEW.last_done_date IS NOT OLD.last_done_date
  OR NEW.last_done_odometer IS NOT OLD.last_done_odometer
  OR (NEW.cached_status='on_track' AND OLD.cached_status IS NOT 'on_track')
BEGIN
  DELETE FROM telegram_reminder_delivery WHERE rule_id=NEW.id;
END;
