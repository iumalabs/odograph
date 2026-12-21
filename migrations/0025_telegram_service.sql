ALTER TABLE telegram_fuel ADD COLUMN service_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (service_enabled IN (0, 1));
