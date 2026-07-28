import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS team_orchestration_events (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      workflow_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_team_events_workflow_sequence
    ON team_orchestration_events(workflow_id, sequence)
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_team_workflow_insert_event
    AFTER INSERT ON projection_team_workflows
    BEGIN
      INSERT INTO team_orchestration_events(workflow_id, event_type, entity_id, payload_json, created_at)
      VALUES (NEW.workflow_id, 'team.workflow.created', NEW.workflow_id, json_object(
        'title', NEW.title, 'status', NEW.status, 'profiles', json(NEW.profiles_json),
        'maxRepairAttempts', NEW.max_repair_attempts
      ), NEW.created_at);
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_team_workflow_update_event
    AFTER UPDATE ON projection_team_workflows
    BEGIN
      INSERT INTO team_orchestration_events(workflow_id, event_type, entity_id, payload_json, created_at)
      VALUES (NEW.workflow_id, 'team.workflow.status-changed', NEW.workflow_id, json_object(
        'previousStatus', OLD.status, 'status', NEW.status
      ), NEW.updated_at);
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_team_work_item_insert_event
    AFTER INSERT ON projection_team_work_items
    BEGIN
      INSERT INTO team_orchestration_events(workflow_id, event_type, entity_id, payload_json, created_at)
      VALUES (NEW.workflow_id, 'team.work-item.created', NEW.work_item_id, json_object(
        'ordinal', NEW.ordinal, 'title', NEW.title, 'status', NEW.status
      ), NEW.created_at);
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_team_work_item_update_event
    AFTER UPDATE ON projection_team_work_items
    BEGIN
      INSERT INTO team_orchestration_events(workflow_id, event_type, entity_id, payload_json, created_at)
      VALUES (NEW.workflow_id, 'team.work-item.status-changed', NEW.work_item_id, json_object(
        'previousStatus', OLD.status, 'status', NEW.status, 'repairAttempt', NEW.repair_attempt
      ), NEW.updated_at);
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_team_run_insert_event
    AFTER INSERT ON projection_team_runs
    BEGIN
      INSERT INTO team_orchestration_events(workflow_id, event_type, entity_id, payload_json, created_at)
      VALUES (NEW.workflow_id, 'team.run.queued', NEW.run_id, json_object(
        'role', NEW.role, 'workItemId', NEW.work_item_id, 'status', NEW.status
      ), COALESCE(NEW.started_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_team_run_update_event
    AFTER UPDATE ON projection_team_runs
    BEGIN
      INSERT INTO team_orchestration_events(workflow_id, event_type, entity_id, payload_json, created_at)
      VALUES (NEW.workflow_id, CASE
        WHEN NEW.status = 'completed' THEN 'team.run.completed'
        WHEN NEW.status IN ('failed', 'interrupted', 'cancelled') THEN 'team.run.failed'
        WHEN NEW.provider_session_thread_id IS NOT NULL AND OLD.provider_session_thread_id IS NULL THEN 'team.run.provider-bound'
        ELSE 'team.run.started'
      END, NEW.run_id, json_object(
        'previousStatus', OLD.status, 'status', NEW.status,
        'providerSessionThreadId', NEW.provider_session_thread_id, 'failure', NEW.failure
      ), COALESCE(NEW.completed_at, NEW.started_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS trg_team_artifact_insert_event
    AFTER INSERT ON projection_team_artifacts
    BEGIN
      INSERT INTO team_orchestration_events(workflow_id, event_type, entity_id, payload_json, created_at)
      VALUES (NEW.workflow_id, 'team.artifact.created', NEW.artifact_id, json_object(
        'kind', NEW.kind, 'workItemId', NEW.work_item_id, 'runId', NEW.run_id,
        'version', NEW.version
      ), NEW.created_at);
    END
  `;
});
