import type { TeamRun } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ProviderServiceError } from "../../provider/Errors.ts";
import type { ProjectionRepositoryError } from "../../persistence/Errors.ts";

export interface TeamRunCoordinatorShape {
  /** Starts an isolated native provider session for one team role. */
  readonly launch: (input: {
    run: TeamRun;
    cwd: string;
    prompt: string;
  }) => Effect.Effect<TeamRun, ProviderServiceError | ProjectionRepositoryError>;
  /** Selects the next dependency-ready item and launches its executor. */
  readonly launchNextExecutor: (
    threadId: TeamRun["threadId"],
  ) => Effect.Effect<TeamRun | null, ProviderServiceError | ProjectionRepositoryError>;
  readonly launchLeadPlanning: (
    threadId: TeamRun["threadId"],
    goal: string,
  ) => Effect.Effect<TeamRun | null, ProviderServiceError | ProjectionRepositoryError>;
  readonly messageRun: (
    threadId: TeamRun["threadId"],
    runId: TeamRun["id"],
    message: string,
  ) => Effect.Effect<void, ProviderServiceError | ProjectionRepositoryError>;
  readonly interruptRun: (
    threadId: TeamRun["threadId"],
    runId: TeamRun["id"],
  ) => Effect.Effect<void, ProviderServiceError | ProjectionRepositoryError>;
  readonly respondToApproval: (
    threadId: TeamRun["threadId"],
    runId: TeamRun["id"],
    requestId: string,
    decision: "accept" | "acceptForSession" | "decline" | "cancel",
  ) => Effect.Effect<void, ProviderServiceError | ProjectionRepositoryError>;
  readonly respondToUserInput: (
    threadId: TeamRun["threadId"],
    runId: TeamRun["id"],
    requestId: string,
    answers: Record<string, unknown>,
  ) => Effect.Effect<void, ProviderServiceError | ProjectionRepositoryError>;
  /** Begins lifecycle ingestion for all run-scoped provider sessions. */
  readonly start: () => Effect.Effect<void>;
}

export class TeamRunCoordinator extends Context.Service<
  TeamRunCoordinator,
  TeamRunCoordinatorShape
>()("t3/team/Services/TeamRunCoordinator") {}
