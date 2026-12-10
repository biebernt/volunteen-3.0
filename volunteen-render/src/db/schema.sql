-- VOLUNTEEN database schema (SQLite)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash   TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','supervisor','admin')),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  first_name      TEXT NOT NULL,
  last_name       TEXT NOT NULL,
  username        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  birthdate       TEXT,                 -- YYYY-MM-DD, never shown to other members
  bio             TEXT DEFAULT '',
  interests       TEXT DEFAULT '',
  preferred_categories TEXT DEFAULT '[]', -- JSON array of category ids
  location_general TEXT DEFAULT '',
  avatar_path     TEXT,
  guardian_name   TEXT,
  guardian_email  TEXT,
  guardian_phone  TEXT,
  guardian_consent TEXT NOT NULL DEFAULT 'not_required' CHECK (guardian_consent IN ('not_required','pending','verified','rejected')),
  guardian_consent_at TEXT,
  guardian_consent_by INTEGER REFERENCES users(id),
  terms_accepted_at TEXT,
  level           INTEGER NOT NULL DEFAULT 0,   -- cached, recomputed from validated records
  is_demo         INTEGER NOT NULL DEFAULT 0,
  last_login_at   TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  sid        TEXT PRIMARY KEY,
  data       TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  icon        TEXT NOT NULL,
  color       TEXT NOT NULL,
  description TEXT DEFAULT '',
  active      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS partners (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  description   TEXT DEFAULT '',
  logo_path     TEXT,
  contact_name  TEXT DEFAULT '',
  contact_email TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  website       TEXT DEFAULT '',
  location      TEXT DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('prospect','active','paused','ended')),
  is_demo       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS quests (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  title              TEXT NOT NULL,
  summary            TEXT NOT NULL,
  description        TEXT NOT NULL,
  objectives         TEXT DEFAULT '',
  tasks              TEXT DEFAULT '',
  requirements       TEXT DEFAULT '',
  what_to_bring      TEXT DEFAULT '',
  safety_info        TEXT DEFAULT '',
  supervision_info   TEXT DEFAULT '',
  category_id        INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  partner_id         INTEGER REFERENCES partners(id) ON DELETE SET NULL,
  location           TEXT NOT NULL,
  format             TEXT NOT NULL DEFAULT 'in_person' CHECK (format IN ('in_person','virtual','hybrid')),
  activity_type      TEXT NOT NULL DEFAULT 'field' CHECK (activity_type IN ('field','event','workshop','campaign','ongoing')),
  start_at           TEXT NOT NULL,   -- local ISO 'YYYY-MM-DDTHH:MM'
  end_at             TEXT NOT NULL,
  planned_hours      REAL NOT NULL DEFAULT 2,
  capacity           INTEGER NOT NULL DEFAULT 10,
  difficulty         TEXT NOT NULL DEFAULT 'easy' CHECK (difficulty IN ('easy','medium','hard')),
  min_age            INTEGER NOT NULL DEFAULT 13,
  requires_approval  INTEGER NOT NULL DEFAULT 0,
  requires_guardian_consent INTEGER NOT NULL DEFAULT 1,
  cancel_deadline_hours INTEGER NOT NULL DEFAULT 24,
  status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','cancelled','closed')),
  featured           INTEGER NOT NULL DEFAULT 0,
  cover_path         TEXT,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  is_demo            INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_quests_status ON quests(status, start_at);

CREATE TABLE IF NOT EXISTS registrations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  quest_id      INTEGER NOT NULL REFERENCES quests(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL CHECK (status IN ('pending','approved','waitlisted','rejected','cancelled','attended','no_show','completed')),
  quest_role    TEXT NOT NULL DEFAULT 'participant' CHECK (quest_role IN ('participant','organizer','leader')),
  motivation    TEXT DEFAULT '',
  admin_note    TEXT DEFAULT '',
  verified_hours REAL,
  verified_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verified_at   TEXT,
  attended_at   TEXT,
  cancelled_at  TEXT,
  is_demo       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (quest_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_reg_user ON registrations(user_id, status);

CREATE TABLE IF NOT EXISTS badges (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  slug           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  description    TEXT NOT NULL,
  icon           TEXT NOT NULL,
  color          TEXT NOT NULL DEFAULT '#FFC21A',
  -- auto rules: quests_completed, distinct_categories, category_completed, organizer, leader
  -- manual: awarded by HQ for responsibility, collaboration, etc.
  criteria_type  TEXT NOT NULL CHECK (criteria_type IN ('quests_completed','distinct_categories','category_completed','organizer','leader','returning','manual')),
  criteria_value INTEGER NOT NULL DEFAULT 1,
  category_id    INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_badges (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id   INTEGER NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
  quest_id   INTEGER REFERENCES quests(id) ON DELETE SET NULL,
  awarded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note       TEXT DEFAULT '',
  awarded_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, badge_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT DEFAULT '',
  link       TEXT DEFAULT '',
  read_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, read_at);

CREATE TABLE IF NOT EXISTS activity_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  subject_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  INTEGER,
  meta       TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS site_content (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
