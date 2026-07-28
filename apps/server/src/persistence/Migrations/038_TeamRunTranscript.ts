import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS projection_team_run_transcript_entries (
      entry_id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(run_id, sequence)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_team_run_transcript_run_sequence
    ON projection_team_run_transcript_entries(run_id, sequence)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_team_run_transcript_workflow_created
    ON projection_team_run_transcript_entries(workflow_id, created_at)
  `;
});
