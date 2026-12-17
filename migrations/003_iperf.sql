CREATE TABLE IF NOT EXISTS iperf_results (
 experimentId INTEGER PRIMARY KEY REFERENCES experiments(id),
 settings TEXT NOT NULL CHECK(json_valid(settings)),
 summary TEXT CHECK(summary IS NULL OR json_valid(summary)),
 raw TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS iperf_intervals (
 experimentId INTEGER NOT NULL REFERENCES iperf_results(experimentId),
 seq INTEGER NOT NULL, sample TEXT NOT NULL CHECK(json_valid(sample)),
 PRIMARY KEY(experimentId,seq)
);
PRAGMA user_version=3;
