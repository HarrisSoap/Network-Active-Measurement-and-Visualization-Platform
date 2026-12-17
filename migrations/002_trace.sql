CREATE TABLE IF NOT EXISTS trace_results(
 experimentId INTEGER PRIMARY KEY REFERENCES experiments(id),
 reason TEXT CHECK(reason IN ('reached','limit','unreachable','incomplete')),
 raw TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS trace_hops(
 experimentId INTEGER NOT NULL REFERENCES trace_results(experimentId),
 ttl INTEGER NOT NULL CHECK(ttl BETWEEN 1 AND 30),
 addresses TEXT NOT NULL CHECK(json_valid(addresses)),
 probes TEXT NOT NULL CHECK(json_array_length(probes)=3),
 unreachable INTEGER NOT NULL CHECK(unreachable IN (0,1)),
 PRIMARY KEY(experimentId,ttl)
);
PRAGMA user_version=2;
