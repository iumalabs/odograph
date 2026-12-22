-- Migration number: 0029 	 2026-12-22T13:45:33.141Z
ALTER TABLE telegram_vehicles ADD COLUMN stats_enabled INTEGER NOT NULL DEFAULT 0 CHECK (stats_enabled IN (0, 1));
