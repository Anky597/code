import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as DateTime from "effect/DateTime";

import { ProjectionTeamWorkflowRepository } from "../../persistence/Services/ProjectionTeamWorkflows.ts";
import { canTransitionWorkItem, canTransitionWorkflow } from "../workflowState.ts";
import {
  TeamWorkflowService,
  type TeamWorkflowServiceShape,
} from "../Services/TeamWorkflowService.ts";

const make = Effect.gen(function* () {
  const repository = yield* ProjectionTeamWorkflowRepository;
  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  const getSnapshot: TeamWorkflowServiceShape["getSnapshot"] = (threadId) =>
    Effect.gen(function* () {
      const workflow = yield* repository.getWorkflowByThreadId(threadId);
      if (workflow === null) return null;
      const [workItems, runs, artifacts] = yield* Effect.all([
        repository.listWorkItems(workflow.id),
        repository.listRuns(workflow.id),
        repository.listArtifacts(workflow.id),
      ]);
      return { workflow, workItems, runs, artifacts };
    });
  const create: TeamWorkflowServiceShape["create"] = (workflow, plan) =>
    repository.upsertWorkflow(workflow).pipe(Effect.andThen(repository.appendArtifact(plan)));
  const getRunById: TeamWorkflowServiceShape["getRunById"] = (threadId, runId) =>
    repository
      .getRunById(runId)
      .pipe(Effect.map((run) => (run?.threadId === threadId ? run : null)));
  const listRunTranscript: TeamWorkflowServiceShape["listRunTranscript"] = (runId) =>
    repository.listRunTranscript(runId);
  const approvePlan: TeamWorkflowServiceShape["approvePlan"] = (threadId, workItems) =>
    Effect.gen(function* () {
      const workflow = yield* repository.getWorkflowByThreadId(threadId);
      if (!workflow || !canTransitionWorkflow(workflow.status, "running")) {
        return yield* Effect.die(
          new Error("Team workflow cannot be approved in its current state."),
        );
      }
      const updated = {
        ...workflow,
        status: "running" as const,
        updatedAt: yield* nowIso,
      };
      yield* repository.upsertWorkflow(updated);
      yield* Effect.forEach(workItems, repository.upsertWorkItem, { discard: true });
      return updated;
    });
  const setStatus: TeamWorkflowServiceShape["setStatus"] = (threadId, status) =>
    Effect.gen(function* () {
      const workflow = yield* repository.getWorkflowByThreadId(threadId);
      if (!workflow || !canTransitionWorkflow(workflow.status, status)) {
        return yield* Effect.die(new Error("Invalid team workflow status transition."));
      }
      const updated = {
        ...workflow,
        status,
        updatedAt: yield* nowIso,
        completedAt: status === "cancelled" ? workflow.completedAt : null,
      };
      yield* repository.upsertWorkflow(updated);
      return updated;
    });
  const retryWorkItem: TeamWorkflowServiceShape["retryWorkItem"] = (threadId, workItemId) =>
    Effect.gen(function* () {
      const workflow = yield* repository.getWorkflowByThreadId(threadId);
      if (!workflow) return yield* Effect.die(new Error("Team workflow was not found."));
      const workItems = yield* repository.listWorkItems(workflow.id);
      const workItem = workItems.find((item) => item.id === workItemId);
      if (!workItem || !["blocked", "failed", "changes-requested"].includes(workItem.status)) {
        return yield* Effect.die(new Error("Team work item is not retryable."));
      }
      const updatedAt = yield* nowIso;
      yield* repository.upsertWorkItem({
        ...workItem,
        status: "ready",
        activeRunId: null,
        updatedAt,
      });
      const updatedWorkflow =
        workflow.status === "paused"
          ? { ...workflow, status: "running" as const, updatedAt }
          : workflow;
      if (updatedWorkflow !== workflow) yield* repository.upsertWorkflow(updatedWorkflow);
      return updatedWorkflow;
    });
  const transitionWorkItem: TeamWorkflowServiceShape["transitionWorkItem"] = (workItem) =>
    repository.upsertWorkItem(workItem);
  const recordRun: TeamWorkflowServiceShape["recordRun"] = repository.upsertRun;
  const recordArtifact: TeamWorkflowServiceShape["recordArtifact"] = repository.appendArtifact;
  const review: TeamWorkflowServiceShape["review"] = ({
    workflow,
    workItem,
    approved,
    artifact,
    updatedAt,
  }) =>
    Effect.gen(function* () {
      const status = approved ? ("approved" as const) : ("changes-requested" as const);
      if (!canTransitionWorkItem(workItem.status, status)) {
        return yield* Effect.die(new Error("Invalid team work item review transition."));
      }
      const next = {
        ...workItem,
        status,
        activeRunId: null,
        repairAttempt: approved ? workItem.repairAttempt : workItem.repairAttempt + 1,
        updatedAt,
      };
      if (!approved && next.repairAttempt > workflow.maxRepairAttempts) {
        return yield* Effect.die(new Error("Team workflow repair attempt limit reached."));
      }
      yield* repository.appendArtifact(artifact);
      yield* repository.upsertWorkItem(next);
      return next;
    });
  return {
    getSnapshot,
    getRunById,
    listRunTranscript,
    create,
    approvePlan,
    setStatus,
    retryWorkItem,
    transitionWorkItem,
    recordRun,
    recordArtifact,
    review,
  } satisfies TeamWorkflowServiceShape;
});

export const TeamWorkflowServiceLive = Layer.effect(TeamWorkflowService, make);
