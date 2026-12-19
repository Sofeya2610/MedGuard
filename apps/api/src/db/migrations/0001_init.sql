-- MedGuard SQLite schema (adapted from spec Appendix A; 19 core tables + technical tables)
-- IDs: UUID v4 text for user data, INTEGER for reference data. Timestamps: ISO-8601 UTC text. Booleans 0/1.

CREATE TABLE users (
  id             TEXT PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash  TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'patient' CHECK (role IN ('patient','caregiver','admin')),
  timezone       TEXT NOT NULL DEFAULT 'Europe/Kyiv',
  locale         TEXT NOT NULL DEFAULT 'uk' CHECK (locale IN ('uk','en')),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0,1)),
  created_at     TEXT NOT NULL,
  deleted_at     TEXT
);

CREATE TABLE patient_profiles (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  birth_date TEXT,
  sex        TEXT CHECK (sex IN ('F','M','O')),
  conditions TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(conditions)),
  allergies  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(allergies)),
  updated_at TEXT NOT NULL
);

CREATE TABLE refresh_tokens (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id  TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX ix_refresh_user ON refresh_tokens(user_id);
CREATE INDEX ix_refresh_family ON refresh_tokens(family_id);

CREATE TABLE consents (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('health_data','notifications','terms')),
  version    TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX ix_consents_user ON consents(user_id, type);

CREATE TABLE care_links (
  id                    TEXT PRIMARY KEY,
  patient_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caregiver_id          TEXT REFERENCES users(id) ON DELETE CASCADE,
  invite_email          TEXT NOT NULL COLLATE NOCASE,
  status                TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked')),
  can_view_history      INTEGER NOT NULL DEFAULT 1 CHECK (can_view_history IN (0,1)),
  receive_missed_alerts INTEGER NOT NULL DEFAULT 1 CHECK (receive_missed_alerts IN (0,1)),
  created_at            TEXT NOT NULL,
  UNIQUE (patient_id, invite_email)
);
CREATE INDEX ix_care_caregiver ON care_links(caregiver_id, status);
CREATE INDEX ix_care_email ON care_links(invite_email);

-- ===== Reference data =====
CREATE TABLE active_substances (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name_uk    TEXT,
  rxcui      TEXT,
  ddinter_id TEXT,
  atc_code   TEXT
);

CREATE TABLE drugs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trade_name  TEXT NOT NULL,
  inn         TEXT,
  form        TEXT,
  strength    TEXT,
  rxcui       TEXT,
  atc_code    TEXT,
  drlz_reg_no TEXT,
  source      TEXT NOT NULL DEFAULT 'drlz',
  normalized  INTEGER NOT NULL DEFAULT 0 CHECK (normalized IN (0,1)),
  updated_at  TEXT NOT NULL
);
CREATE INDEX ix_drugs_atc ON drugs(atc_code);
CREATE UNIQUE INDEX ux_drugs_reg ON drugs(drlz_reg_no) WHERE drlz_reg_no IS NOT NULL;

CREATE TABLE drug_aliases (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  drug_id INTEGER NOT NULL REFERENCES drugs(id) ON DELETE CASCADE,
  alias   TEXT NOT NULL,
  UNIQUE (drug_id, alias)
);

CREATE TABLE drug_substances (
  drug_id      INTEGER NOT NULL REFERENCES drugs(id) ON DELETE CASCADE,
  substance_id INTEGER NOT NULL REFERENCES active_substances(id) ON DELETE RESTRICT,
  strength     TEXT,
  PRIMARY KEY (drug_id, substance_id)
);
CREATE INDEX ix_drug_substances_sub ON drug_substances(substance_id);

CREATE TABLE interactions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  substance_a_id INTEGER NOT NULL REFERENCES active_substances(id) ON DELETE CASCADE,
  substance_b_id INTEGER NOT NULL REFERENCES active_substances(id) ON DELETE CASCADE,
  severity       TEXT NOT NULL CHECK (severity IN ('major','moderate','minor','unknown')),
  mechanism      TEXT,
  recommendation TEXT,
  source         TEXT NOT NULL,
  license        TEXT,
  CHECK (substance_a_id < substance_b_id),
  UNIQUE (substance_a_id, substance_b_id, source)
);
CREATE INDEX ix_interactions_b ON interactions(substance_b_id);

CREATE TABLE contraindications (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  substance_id   INTEGER NOT NULL REFERENCES active_substances(id) ON DELETE CASCADE,
  condition_code TEXT NOT NULL,
  severity       TEXT NOT NULL CHECK (severity IN ('major','moderate','minor','unknown')),
  note           TEXT,
  source         TEXT NOT NULL
);
CREATE INDEX ix_contra_sub ON contraindications(substance_id, condition_code);

-- ===== Course and schedule =====
CREATE TABLE prescriptions (
  id           TEXT PRIMARY KEY,
  patient_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  drug_id      INTEGER NOT NULL REFERENCES drugs(id),
  dose_amount  REAL NOT NULL CHECK (dose_amount > 0),
  dose_unit    TEXT NOT NULL,
  with_food    INTEGER NOT NULL DEFAULT 0 CHECK (with_food IN (0,1)),
  instructions TEXT,
  start_date   TEXT NOT NULL,
  end_date     TEXT,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed','cancelled')),
  created_at   TEXT NOT NULL,
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX ix_rx_patient_status ON prescriptions(patient_id, status);

CREATE TABLE schedules (
  id              TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  time_of_day     TEXT NOT NULL,
  days_of_week    TEXT NOT NULL DEFAULT '[1,2,3,4,5,6,7]' CHECK (json_valid(days_of_week)),
  tz              TEXT NOT NULL,
  grace_minutes   INTEGER NOT NULL DEFAULT 60 CHECK (grace_minutes BETWEEN 5 AND 720),
  active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  -- occurrences before this instant are never materialised (schedule creation / tz change / replacement)
  effective_from  TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'
);
CREATE INDEX ix_schedules_rx ON schedules(prescription_id);

CREATE TABLE intake_events (
  id            TEXT PRIMARY KEY,
  schedule_id   TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  patient_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  planned_at    TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','notified','taken','snoozed','skipped','missed')),
  taken_at      TEXT,
  snoozed_until TEXT,
  note          TEXT,
  UNIQUE (schedule_id, planned_at)
);
CREATE INDEX ix_intake_patient_time ON intake_events(patient_id, planned_at DESC);
CREATE INDEX ix_intake_open ON intake_events(status) WHERE status IN ('planned','notified','snoozed');

-- ===== Compatibility checks (findings are snapshots) =====
CREATE TABLE compatibility_checks (
  id              TEXT PRIMARY KEY,
  patient_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger         TEXT NOT NULL CHECK (trigger IN ('add_drug','profile_change','manual','dataset_update')),
  max_severity    TEXT NOT NULL CHECK (max_severity IN ('major','moderate','minor','unknown','none')),
  input_hash      TEXT NOT NULL,
  data_version    TEXT NOT NULL,
  unverified_drugs TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(unverified_drugs)),
  created_at      TEXT NOT NULL
);
CREATE INDEX ix_checks_patient ON compatibility_checks(patient_id, created_at DESC);

CREATE TABLE compat_findings (
  id              TEXT PRIMARY KEY,
  check_id        TEXT NOT NULL REFERENCES compatibility_checks(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('drug_drug','duplication','drug_condition')),
  interaction_id  INTEGER REFERENCES interactions(id) ON DELETE SET NULL,
  contra_id       INTEGER REFERENCES contraindications(id) ON DELETE SET NULL,
  drug_a_id       INTEGER REFERENCES drugs(id) ON DELETE SET NULL,
  drug_b_id       INTEGER REFERENCES drugs(id) ON DELETE SET NULL,
  severity        TEXT NOT NULL CHECK (severity IN ('major','moderate','minor','unknown')),
  message         TEXT NOT NULL,
  mechanism       TEXT,
  recommendation  TEXT,
  source          TEXT NOT NULL DEFAULT 'unknown',
  acknowledged_at TEXT
);
CREATE INDEX ix_findings_check ON compat_findings(check_id);

-- ===== Notifications =====
CREATE TABLE notification_channels (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type              TEXT NOT NULL CHECK (type IN ('email','push','telegram')),
  address           TEXT NOT NULL,
  push_subscription TEXT CHECK (push_subscription IS NULL OR json_valid(push_subscription)),
  verified          INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0,1)),
  enabled           INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  quiet_from        TEXT,
  quiet_to          TEXT,
  created_at        TEXT NOT NULL,
  UNIQUE (user_id, type, address)
);

CREATE TABLE notifications (
  id                TEXT PRIMARY KEY,
  event_id          TEXT NOT NULL REFERENCES intake_events(id) ON DELETE CASCADE,
  channel_id        TEXT NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
  recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL DEFAULT 'reminder' CHECK (kind IN ('reminder','escalation')),
  round             INTEGER NOT NULL DEFAULT 0,  -- increments on every re-notification after a snooze
  status            TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','delivered','failed')),
  provider_msg_id   TEXT,
  attempts          INTEGER NOT NULL DEFAULT 0,
  next_attempt_at   TEXT,
  created_at        TEXT NOT NULL,
  sent_at           TEXT,
  error             TEXT,
  UNIQUE (event_id, channel_id, kind, round)
);
CREATE INDEX ix_notif_event ON notifications(event_id);
CREATE INDEX ix_notif_due ON notifications(next_attempt_at) WHERE status = 'queued';

-- ===== Technical =====
CREATE TABLE audit_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   TEXT,
  action    TEXT NOT NULL,
  entity    TEXT,
  entity_id TEXT,
  payload   TEXT CHECK (payload IS NULL OR json_valid(payload)),
  ip        TEXT,
  at        TEXT NOT NULL
);
CREATE INDEX ix_audit_user_time ON audit_log(user_id, at DESC);

CREATE TABLE sync_runs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source       TEXT NOT NULL,
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  status       TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','success','failed')),
  rows_added   INTEGER NOT NULL DEFAULT 0,
  rows_updated INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  stats        TEXT CHECK (stats IS NULL OR json_valid(stats)),
  error        TEXT
);

CREATE TABLE one_time_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('verify_email','verify_channel','reset_password','telegram_link')),
  token_hash  TEXT NOT NULL UNIQUE,
  meta        TEXT,
  expires_at  TEXT NOT NULL,
  consumed_at TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX ix_ott_user ON one_time_tokens(user_id, type);

CREATE TABLE idempotency_keys (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key           TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE telegram_updates (
  update_id INTEGER PRIMARY KEY,
  received_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE drug_search USING fts5(search_text, tokenize='trigram');
