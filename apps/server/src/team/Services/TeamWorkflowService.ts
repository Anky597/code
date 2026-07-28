import type {
  TeamArtifact,
  TeamRun,
  TeamRunDetail,
  TeamWorkItem,
  TeamWorkflow,
  TeamWorkflowSnapshot,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { ProjectionRepositoryError } from "../../persistence/Errors.ts";

export interface TeamWorkflowServiceShape {
  readonly getSnapshot: (
    threadId: ThreadId,
  ) => Effect.Effect<TeamWorkflowSnapshot | null, ProjectionRepositoryError>;
  readonly getRunById: (
    threadId: ThreadId,
    runId: TeamRun["id"],
  ) => Effect.Effect<TeamRun | null, ProjectionRepositoryError>;
  readonly listRunTranscript: (
    runId: TeamRun["id"],
  ) => Effect.Effect<TeamRunDetail["transcript"], ProjectionRepositoryError>;
  readonly create: (
    workflow: TeamWorkflow,
    plan: TeamArtifact,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly approvePlan: (
    threadId: ThreadId,
    workItems: ReadonlyArray<TeamWorkItem>,
  ) => Effect.Effect<TeamWorkflow, ProjectionRepositoryError>;
  readonly setStatus: (
    threadId: ThreadId,
    status: "paused" | "running" | "cancelled",
  ) => Effect.Effect<TeamWorkflow, ProjectionRepositoryError>;
  readonly retryWorkItem: (
    threadId: ThreadId,
    workItemId: TeamWorkItem["id"],
  ) => Effect.Effect<TeamWorkflow, ProjectionRepositoryError>;
  readonly transitionWorkItem: (
    workItem: TeamWorkItem,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly recordRun: (run: TeamRun) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly recordArtifact: (
    artifact: TeamArtifact,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly review: (input: {
    workflow: TeamWorkflow;
    workItem: TeamWorkItem;
    approved: boolean;
    artifact: TeamArtifact;
    updatedAt: string;
  }) => Effect.Effect<TeamWorkItem, ProjectionRepositoryError>;
}

export class TeamWorkflowService extends Context.Service<
  TeamWorkflowService,
  TeamWorkflowServiceShape
>()("t3/team/Services/TeamWorkflowService") {}
