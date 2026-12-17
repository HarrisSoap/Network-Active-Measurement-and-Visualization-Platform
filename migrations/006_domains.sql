ALTER TABLE targets ADD COLUMN domain TEXT;
ALTER TABLE experiments ADD COLUMN domain TEXT;
PRAGMA user_version=6;
