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
