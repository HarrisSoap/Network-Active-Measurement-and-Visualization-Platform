ALTER TABLE experiments ADD COLUMN retryOf INTEGER REFERENCES experiments(id);
ALTER TABLE experiments ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;
CREATE INDEX retry_history ON experiments(retryOf);
-- The task primary key already allows one instance of each tool per experiment.
CREATE VIEW experiment_state AS
SELECT e.id, CASE WHEN count(*)>1 THEN 'combined' ELSE min(t.tool) END tool,
 CASE
   WHEN e.cancelled THEN 'cancelled'
   WHEN count(*)=sum(t.status='queued') THEN 'queued'
   WHEN sum(t.status IN ('running','queued'))>0 THEN 'running'
   WHEN count(*)=sum(t.status='succeeded') THEN 'succeeded'
   WHEN sum(t.status='succeeded')>0 THEN 'partial'
   WHEN sum(t.status='failed')>0 THEN 'failed'
   ELSE 'cancelled'
 END status
 FROM experiments e JOIN tasks t ON t.experimentId=e.id GROUP BY e.id;
PRAGMA user_version=4;
