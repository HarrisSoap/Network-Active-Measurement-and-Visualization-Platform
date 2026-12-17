ALTER TABLE targets ADD COLUMN manual INTEGER NOT NULL DEFAULT 0 CHECK (manual IN (0,1));
ALTER TABLE targets ADD COLUMN iperfPort INTEGER CHECK (iperfPort BETWEEN 1024 AND 65535);
CREATE UNIQUE INDEX manual_target_ip ON targets(ipv4) WHERE manual=1;
PRAGMA user_version=5;
