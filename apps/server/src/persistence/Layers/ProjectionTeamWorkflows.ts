import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { toPersistenceSqlError } from "../Errors.ts";
import {
  ProjectionTeamWorkflowRepository,
  type ProjectionTeamWorkflowRepositoryShape,
} from "../Services/ProjectionTeamWorkflows.ts";
import type { TeamRun, TeamRunTranscriptEntry, TeamWorkItem } from "@t3tools/contracts";

const parseJson = <A>(value: string): A => JSON.parse(value) as A;

const makeProjectionTeamWorkflowRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const upsertWorkflow: ProjectionTeamWorkflowRepositoryShape["upsertWorkflow"] = (workflow) =>
    sql`
      INSERT INTO projection_team_workflows (workflow_id, thread_id, title, status, profiles_json, max_repair_attempts, created_at, updated_at, completed_at)
      VALUES (${workflow.id}, ${workflow.threadId}, ${workflow.title}, ${workflow.status}, ${JSON.stringify({ lead: workflow.leadProfile, executor: workflow.executorProfile, reviewer: workflow.reviewerProfile })}, ${workflow.maxRepairAttempts}, ${workflow.createdAt}, ${workflow.updatedAt}, ${workflow.completedAt})
      ON CONFLICT(workflow_id) DO UPDATE SET title=excluded.title, status=excluded.status, profiles_json=excluded.profiles_json, max_repair_attempts=excluded.max_repair_attempts, updated_at=excluded.updated_at, completed_at=excluded.completed_at
    `.pipe(
      Effect.asVoid,
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.upsertWorkflow")),
    );
  const upsertWorkItem: ProjectionTeamWorkflowRepositoryShape["upsertWorkItem"] = (item) =>
    sql`
      INSERT INTO projection_team_work_items (work_item_id, workflow_id, ordinal, title, brief, acceptance_criteria_json, allowed_paths_json, verification_commands_json, dependency_ids_json, status, active_run_id, repair_attempt, created_at, updated_at)
      VALUES (${item.id}, ${item.workflowId}, ${item.ordinal}, ${item.title}, ${item.brief}, ${JSON.stringify(item.acceptanceCriteria)}, ${JSON.stringify(item.allowedPaths)}, ${JSON.stringify(item.verificationCommands)}, ${JSON.stringify(item.dependencyIds)}, ${item.status}, ${item.activeRunId}, ${item.repairAttempt}, ${item.createdAt}, ${item.updatedAt})
      ON CONFLICT(work_item_id) DO UPDATE SET title=excluded.title, brief=excluded.brief, acceptance_criteria_json=excluded.acceptance_criteria_json, allowed_paths_json=excluded.allowed_paths_json, verification_commands_json=excluded.verification_commands_json, dependency_ids_json=excluded.dependency_ids_json, status=excluded.status, active_run_id=excluded.active_run_id, repair_attempt=excluded.repair_attempt, updated_at=excluded.updated_at
    `.pipe(
      Effect.asVoid,
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.upsertWorkItem")),
    );
  const upsertRun: ProjectionTeamWorkflowRepositoryShape["upsertRun"] = (run) =>
    sql`
      INSERT INTO projection_team_runs (run_id, workflow_id, work_item_id, thread_id, role, profile_json, status, provider_session_thread_id, input_artifact_ids_json, output_artifact_ids_json, started_at, completed_at, failure)
      VALUES (${run.id}, ${run.workflowId}, ${run.workItemId}, ${run.threadId}, ${run.role}, ${JSON.stringify(run.profile)}, ${run.status}, ${run.providerSessionThreadId}, ${JSON.stringify(run.inputArtifactIds)}, ${JSON.stringify(run.outputArtifactIds)}, ${run.startedAt}, ${run.completedAt}, ${run.failure})
      ON CONFLICT(run_id) DO UPDATE SET status=excluded.status, provider_session_thread_id=excluded.provider_session_thread_id, input_artifact_ids_json=excluded.input_artifact_ids_json, output_artifact_ids_json=excluded.output_artifact_ids_json, started_at=excluded.started_at, completed_at=excluded.completed_at, failure=excluded.failure
    `.pipe(
      Effect.asVoid,
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.upsertRun")),
    );
  const appendArtifact: ProjectionTeamWorkflowRepositoryShape["appendArtifact"] = (artifact) =>
    sql`
      INSERT INTO projection_team_artifacts (artifact_id, workflow_id, work_item_id, run_id, kind, version, media_type, payload_json, created_at)
      VALUES (${artifact.id}, ${artifact.workflowId}, ${artifact.workItemId}, ${artifact.runId}, ${artifact.kind}, ${artifact.version}, ${artifact.mediaType}, ${JSON.stringify(artifact.payload)}, ${artifact.createdAt})
    `.pipe(
      Effect.asVoid,
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.appendArtifact")),
    );
  const getWorkflowByThreadId: ProjectionTeamWorkflowRepositoryShape["getWorkflowByThreadId"] = (
    threadId,
  ) =>
    sql<any>`SELECT * FROM projection_team_workflows WHERE thread_id=${threadId} ORDER BY updated_at DESC LIMIT 1`.pipe(
      Effect.map((rows) => {
        const row = rows[0];
        return row
          ? {
              id: row.workflow_id,
              threadId: row.thread_id,
              title: row.title,
              status: row.status,
              leadProfile: parseJson<any>(row.profiles_json).lead,
              executorProfile: parseJson<any>(row.profiles_json).executor,
              reviewerProfile: parseJson<any>(row.profiles_json).reviewer,
              maxRepairAttempts: row.max_repair_attempts,
              createdAt: row.created_at,
              updatedAt: row.updated_at,
              completedAt: row.completed_at,
            }
          : null;
      }),
      Effect.mapError(
        toPersistenceSqlError("ProjectionTeamWorkflowRepository.getWorkflowByThreadId"),
      ),
    );
  const listWorkItems: ProjectionTeamWorkflowRepositoryShape["listWorkItems"] = (workflowId) =>
    sql<any>`SELECT * FROM projection_team_work_items WHERE workflow_id=${workflowId} ORDER BY ordinal`.pipe(
      Effect.map(
        (rows) =>
          rows.map((r) => ({
            id: r.work_item_id,
            workflowId: r.workflow_id,
            ordinal: r.ordinal,
            title: r.title,
            brief: r.brief,
            acceptanceCriteria: parseJson<any>(r.acceptance_criteria_json),
            allowedPaths: parseJson<any>(r.allowed_paths_json),
            verificationCommands: parseJson<any>(r.verification_commands_json),
            dependencyIds: parseJson<any>(r.dependency_ids_json),
            status: r.status,
            activeRunId: r.active_run_id,
            repairAttempt: r.repair_attempt,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          })) as ReadonlyArray<TeamWorkItem>,
      ),
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.listWorkItems")),
    );
  const listRuns: ProjectionTeamWorkflowRepositoryShape["listRuns"] = (workflowId) =>
    sql<any>`SELECT * FROM projection_team_runs WHERE workflow_id=${workflowId} ORDER BY started_at, run_id`.pipe(
      Effect.map(
        (rows) =>
          rows.map((r) => ({
            id: r.run_id,
            workflowId: r.workflow_id,
            workItemId: r.work_item_id,
            threadId: r.thread_id,
            role: r.role,
            profile: parseJson<any>(r.profile_json),
            status: r.status,
            providerSessionThreadId: r.provider_session_thread_id,
            inputArtifactIds: parseJson<any>(r.input_artifact_ids_json),
            outputArtifactIds: parseJson<any>(r.output_artifact_ids_json),
            startedAt: r.started_at,
            completedAt: r.completed_at,
            failure: r.failure,
          })) as ReadonlyArray<TeamRun>,
      ),
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.listRuns")),
    );
  const decodeRun = (r: any): TeamRun => ({
    id: r.run_id,
    workflowId: r.workflow_id,
    workItemId: r.work_item_id,
    threadId: r.thread_id,
    role: r.role,
    profile: parseJson<any>(r.profile_json),
    status: r.status,
    providerSessionThreadId: r.provider_session_thread_id,
    inputArtifactIds: parseJson<any>(r.input_artifact_ids_json),
    outputArtifactIds: parseJson<any>(r.output_artifact_ids_json),
    startedAt: r.started_at,
    completedAt: r.completed_at,
    failure: r.failure,
  });
  const getRunByProviderSessionThreadId: ProjectionTeamWorkflowRepositoryShape["getRunByProviderSessionThreadId"] =
    (providerSessionThreadId) =>
      sql<any>`SELECT * FROM projection_team_runs WHERE provider_session_thread_id=${providerSessionThreadId} LIMIT 1`.pipe(
        Effect.map((rows) => (rows[0] ? decodeRun(rows[0]) : null)),
        Effect.mapError(
          toPersistenceSqlError("ProjectionTeamWorkflowRepository.getRunByProviderSessionThreadId"),
        ),
      );
  const getRunById: ProjectionTeamWorkflowRepositoryShape["getRunById"] = (runId) =>
    sql<any>`SELECT * FROM projection_team_runs WHERE run_id=${runId} LIMIT 1`.pipe(
      Effect.map((rows) => (rows[0] ? decodeRun(rows[0]) : null)),
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.getRunById")),
    );
  const appendRunTranscriptEntry: ProjectionTeamWorkflowRepositoryShape["appendRunTranscriptEntry"] =
    (entry) =>
      sql`
        INSERT INTO projection_team_run_transcript_entries
          (entry_id, workflow_id, run_id, sequence, kind, payload_json, created_at)
        VALUES
          (${entry.id}, ${entry.workflowId}, ${entry.runId}, ${entry.sequence}, ${entry.kind}, ${JSON.stringify(entry.payload)}, ${entry.createdAt})
        ON CONFLICT(run_id, sequence) DO NOTHING
      `.pipe(
        Effect.asVoid,
        Effect.mapError(
          toPersistenceSqlError("ProjectionTeamWorkflowRepository.appendRunTranscriptEntry"),
        ),
      );
  const listRunTranscript: ProjectionTeamWorkflowRepositoryShape["listRunTranscript"] = (runId) =>
    sql<any>`
      SELECT * FROM projection_team_run_transcript_entries
      WHERE run_id=${runId} ORDER BY sequence
    `.pipe(
      Effect.map((rows) =>
        rows.map(
          (row): TeamRunTranscriptEntry => ({
            id: row.entry_id,
            workflowId: row.workflow_id,
            runId: row.run_id,
            sequence: row.sequence,
            kind: row.kind,
            payload: parseJson(row.payload_json),
            createdAt: row.created_at,
          }),
        ),
      ),
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.listRunTranscript")),
    );
  const listActiveRuns: ProjectionTeamWorkflowRepositoryShape["listActiveRuns"] = () =>
    sql<any>`SELECT * FROM projection_team_runs WHERE status IN ('queued', 'starting', 'running', 'awaiting-provider-input') ORDER BY run_id`.pipe(
      Effect.map((rows) => rows.map(decodeRun)),
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.listActiveRuns")),
    );
  const acquireWorkspaceLease: ProjectionTeamWorkflowRepositoryShape["acquireWorkspaceLease"] = (
    workspaceRoot,
    runId,
    acquiredAt,
  ) =>
    sql<any>`
      INSERT INTO projection_team_workspace_leases (workspace_root, run_id, acquired_at)
      VALUES (${workspaceRoot}, ${runId}, ${acquiredAt})
      ON CONFLICT(workspace_root) DO NOTHING
    `.pipe(
      Effect.andThen(
        sql<any>`SELECT run_id FROM projection_team_workspace_leases WHERE workspace_root=${workspaceRoot}`,
      ),
      Effect.map((rows) => rows[0]?.run_id === runId),
      Effect.mapError(
        toPersistenceSqlError("ProjectionTeamWorkflowRepository.acquireWorkspaceLease"),
      ),
    );
  const releaseWorkspaceLease: ProjectionTeamWorkflowRepositoryShape["releaseWorkspaceLease"] = (
    workspaceRoot,
    runId,
  ) =>
    sql`DELETE FROM projection_team_workspace_leases WHERE workspace_root=${workspaceRoot} AND run_id=${runId}`.pipe(
      Effect.asVoid,
      Effect.mapError(
        toPersistenceSqlError("ProjectionTeamWorkflowRepository.releaseWorkspaceLease"),
      ),
    );
  const releaseWorkspaceLeaseByRunId: ProjectionTeamWorkflowRepositoryShape["releaseWorkspaceLeaseByRunId"] =
    (runId) =>
      sql`DELETE FROM projection_team_workspace_leases WHERE run_id=${runId}`.pipe(
        Effect.asVoid,
        Effect.mapError(
          toPersistenceSqlError("ProjectionTeamWorkflowRepository.releaseWorkspaceLeaseByRunId"),
        ),
      );
  const listArtifacts: ProjectionTeamWorkflowRepositoryShape["listArtifacts"] = (workflowId) =>
    sql<any>`SELECT * FROM projection_team_artifacts WHERE workflow_id=${workflowId} ORDER BY version, created_at`.pipe(
      Effect.map((rows) =>
        rows.map((r) => ({
          id: r.artifact_id,
          workflowId: r.workflow_id,
          workItemId: r.work_item_id,
          runId: r.run_id,
          kind: r.kind,
          version: r.version,
          mediaType: r.media_type,
          payload: parseJson(r.payload_json),
          createdAt: r.created_at,
        })),
      ),
      Effect.mapError(toPersistenceSqlError("ProjectionTeamWorkflowRepository.listArtifacts")),
    );
  return {
    upsertWorkflow,
    upsertWorkItem,
    upsertRun,
    appendArtifact,
    getWorkflowByThreadId,
    listWorkItems,
    listRuns,
    getRunByProviderSessionThreadId,
    getRunById,
    appendRunTranscriptEntry,
    listRunTranscript,
    listActiveRuns,
    acquireWorkspaceLease,
    releaseWorkspaceLease,
    releaseWorkspaceLeaseByRunId,
    listArtifacts,
  } satisfies ProjectionTeamWorkflowRepositoryShape;
});

export const ProjectionTeamWorkflowRepositoryLive = Layer.effect(
  ProjectionTeamWorkflowRepository,
  makeProjectionTeamWorkflowRepository,
);
