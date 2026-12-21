CREATE TABLE telegram_vehicles (
  user_id TEXT NOT NULL REFERENCES telegram_fuel(user_id) ON DELETE CASCADE,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  choice TEXT NOT NULL DEFAULT (lower(hex(randomblob(5)))),
  service_enabled INTEGER NOT NULL DEFAULT 0 CHECK (service_enabled IN (0, 1)),
  PRIMARY KEY (user_id, vehicle_id),
  UNIQUE (user_id, choice)
);

INSERT INTO telegram_vehicles (user_id, vehicle_id, service_enabled)
SELECT user_id, vehicle_id, service_enabled FROM telegram_fuel WHERE expires IS NULL;
