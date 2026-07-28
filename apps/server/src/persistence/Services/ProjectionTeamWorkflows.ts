import {
  TeamArtifact,
  TeamRun,
  TeamRunTranscriptEntry,
  TeamWorkItem,
  TeamWorkflow,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ProjectionRepositoryError } from "../Errors.ts";

export interface ProjectionTeamWorkflowRepositoryShape {
  readonly upsertWorkflow: (
    workflow: TeamWorkflow,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly upsertWorkItem: (
    workItem: TeamWorkItem,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly upsertRun: (run: TeamRun) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly appendArtifact: (
    artifact: TeamArtifact,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly getWorkflowByThreadId: (
    threadId: ThreadId,
  ) => Effect.Effect<TeamWorkflow | null, ProjectionRepositoryError>;
  readonly listWorkItems: (
    workflowId: TeamWorkflow["id"],
  ) => Effect.Effect<ReadonlyArray<TeamWorkItem>, ProjectionRepositoryError>;
  readonly listRuns: (
    workflowId: TeamWorkflow["id"],
  ) => Effect.Effect<ReadonlyArray<TeamRun>, ProjectionRepositoryError>;
  readonly getRunByProviderSessionThreadId: (
    providerSessionThreadId: string,
  ) => Effect.Effect<TeamRun | null, ProjectionRepositoryError>;
  readonly getRunById: (
    runId: TeamRun["id"],
  ) => Effect.Effect<TeamRun | null, ProjectionRepositoryError>;
  readonly appendRunTranscriptEntry: (
    entry: TeamRunTranscriptEntry,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly listRunTranscript: (
    runId: TeamRun["id"],
  ) => Effect.Effect<ReadonlyArray<TeamRunTranscriptEntry>, ProjectionRepositoryError>;
  readonly listActiveRuns: () => Effect.Effect<ReadonlyArray<TeamRun>, ProjectionRepositoryError>;
  readonly acquireWorkspaceLease: (
    workspaceRoot: string,
    runId: TeamRun["id"],
    acquiredAt: string,
  ) => Effect.Effect<boolean, ProjectionRepositoryError>;
  readonly releaseWorkspaceLease: (
    workspaceRoot: string,
    runId: TeamRun["id"],
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly releaseWorkspaceLeaseByRunId: (
    runId: TeamRun["id"],
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly listArtifacts: (
    workflowId: TeamWorkflow["id"],
  ) => Effect.Effect<ReadonlyArray<TeamArtifact>, ProjectionRepositoryError>;
}

export class ProjectionTeamWorkflowRepository extends Context.Service<
  ProjectionTeamWorkflowRepository,
  ProjectionTeamWorkflowRepositoryShape
>()("t3/persistence/Services/ProjectionTeamWorkflows/ProjectionTeamWorkflowRepository") {}
