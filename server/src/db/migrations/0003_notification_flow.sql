-- In-app notification feed (patient and caregiver cabinets). External channels keep using `notifications`.
CREATE TABLE inbox_notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN (
               'dose_upcoming','dose_due','dose_last_call','dose_missed','course_ended',
               'care_taken','care_skipped','care_missed','care_course',
               'care_invite','care_revoked','link_accepted','link_declined','link_left')),
  patient_id TEXT REFERENCES users(id) ON DELETE CASCADE,          -- whose data the item is about
  event_id   TEXT REFERENCES intake_events(id) ON DELETE CASCADE,  -- a rescheduled dose takes its reminders with it
  link_id    TEXT REFERENCES care_links(id) ON DELETE CASCADE,
  data       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  read_at    TEXT
);
CREATE INDEX ix_inbox_user ON inbox_notifications(user_id, created_at DESC);
CREATE INDEX ix_inbox_unread ON inbox_notifications(user_id) WHERE read_at IS NULL;
CREATE INDEX ix_inbox_event ON inbox_notifications(event_id);

-- The patient decides separately who learns about taken and skipped doses.
ALTER TABLE care_links ADD COLUMN receive_intake_alerts INTEGER NOT NULL DEFAULT 1 CHECK (receive_intake_alerts IN (0,1));
-- Existing caregivers get it only if they may already see the same data in the history.
UPDATE care_links SET receive_intake_alerts = can_view_history;

-- SQLite cannot change a CHECK in place: rebuild `notifications` with the new kinds.
CREATE TABLE notifications_new (
  id                TEXT PRIMARY KEY,
  event_id          TEXT NOT NULL REFERENCES intake_events(id) ON DELETE CASCADE,
  channel_id        TEXT NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
  recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL DEFAULT 'reminder' CHECK (kind IN ('upcoming','reminder','last_call','escalation','taken','skipped')),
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
INSERT INTO notifications_new SELECT id, event_id, channel_id, recipient_user_id, kind, round, status, provider_msg_id, attempts, next_attempt_at, created_at, sent_at, error FROM notifications;
DROP TABLE notifications;
ALTER TABLE notifications_new RENAME TO notifications;
CREATE INDEX ix_notif_event ON notifications(event_id);
CREATE INDEX ix_notif_due ON notifications(next_attempt_at) WHERE status = 'queued';
