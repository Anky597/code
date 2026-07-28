import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS projection_team_workflows (
      workflow_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      profiles_json TEXT NOT NULL,
      max_repair_attempts INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS projection_team_work_items (
      work_item_id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      title TEXT NOT NULL,
      brief TEXT NOT NULL,
      acceptance_criteria_json TEXT NOT NULL,
      allowed_paths_json TEXT NOT NULL,
      dependency_ids_json TEXT NOT NULL,
      status TEXT NOT NULL,
      active_run_id TEXT,
      repair_attempt INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(workflow_id, ordinal)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS projection_team_runs (
      run_id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      work_item_id TEXT,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL,
      profile_json TEXT NOT NULL,
      status TEXT NOT NULL,
      provider_session_thread_id TEXT,
      input_artifact_ids_json TEXT NOT NULL,
      output_artifact_ids_json TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      failure TEXT
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS projection_team_artifacts (
      artifact_id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      work_item_id TEXT,
      run_id TEXT,
      kind TEXT NOT NULL,
      version INTEGER NOT NULL,
      media_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS projection_team_workspace_leases (
      workspace_root TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      acquired_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_team_workflows_thread_updated ON projection_team_workflows(thread_id, updated_at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_team_work_items_workflow_ordinal ON projection_team_work_items(workflow_id, ordinal)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_team_runs_workflow_status ON projection_team_runs(workflow_id, status)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_team_artifacts_run_version ON projection_team_artifacts(run_id, version)`;
});
