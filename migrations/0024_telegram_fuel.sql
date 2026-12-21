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
  photos INTEGER DEFAULT 0
);

CREATE TABLE telegram_deliveries (
  id INTEGER PRIMARY KEY,
  expires INTEGER NOT NULL
);
