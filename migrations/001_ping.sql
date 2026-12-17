CREATE TABLE IF NOT EXISTS targets(
 id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, ipv4 TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS experiments(
 id INTEGER PRIMARY KEY, requestKey TEXT NOT NULL UNIQUE, params TEXT NOT NULL,
 targetId TEXT NOT NULL REFERENCES targets(id), targetName TEXT NOT NULL, ip TEXT NOT NULL,
 label TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks(
 experimentId INTEGER NOT NULL REFERENCES experiments(id),tool TEXT NOT NULL DEFAULT 'ping',
 status TEXT NOT NULL CHECK(status IN ('queued','running','succeeded','failed','cancelled')),
 source TEXT, adapter TEXT, started INTEGER, finished INTEGER, error TEXT,
 PRIMARY KEY(experimentId,tool)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_running ON tasks(status) WHERE status='running';
CREATE INDEX IF NOT EXISTS task_queue ON tasks(status,experimentId);
CREATE INDEX IF NOT EXISTS host_history ON experiments(targetId,created DESC);
CREATE TABLE IF NOT EXISTS ping_samples(
 experimentId INTEGER NOT NULL REFERENCES experiments(id), seq INTEGER NOT NULL,ts INTEGER NOT NULL,
 outcome TEXT NOT NULL, ms REAL, lt INTEGER NOT NULL, raw TEXT NOT NULL,error TEXT,
 PRIMARY KEY(experimentId,seq)
);
PRAGMA user_version=1;
