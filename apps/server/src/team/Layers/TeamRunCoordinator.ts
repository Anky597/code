import { ThreadId, type ProviderRuntimeEvent, type TeamRun } from "@t3tools/contracts";
import * as Crypto from "effect/Crypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as DateTime from "effect/DateTime";
import * as Ref from "effect/Ref";
import * as Option from "effect/Option";
import { HostProcessPlatform } from "@t3tools/shared/hostProcess";

import { ProjectionTeamWorkflowRepository } from "../../persistence/Services/ProjectionTeamWorkflows.ts";
import { ProviderService } from "../../provider/Services/ProviderService.ts";
import { ProviderValidationError } from "../../provider/Errors.ts";
import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { buildProviderSwitchContextHandoff } from "../../orchestration/Layers/ProviderCommandReactor.ts";
import { GitVcsDriver } from "../../vcs/GitVcsDriver.ts";
import { ProcessRunner } from "../../processRunner.ts";
import {
  TeamRunCoordinator,
  type TeamRunCoordinatorShape,
} from "../Services/TeamRunCoordinator.ts";

const eventFailure = (event: ProviderRuntimeEvent): string | null =>
  event.type === "runtime.error"
    ? event.payload.message
    : event.type === "turn.completed" && event.payload.state !== "completed"
      ? (event.payload.errorMessage ??
        event.payload.stopReason ??
        `Provider turn ${event.payload.state}`)
      : null;

const terminalRunStatus = (
  event: ProviderRuntimeEvent,
  failure: string | null,
): "completed" | "failed" | "interrupted" | "cancelled" => {
  if (event.type === "turn.completed" && event.payload.state === "interrupted")
    return "interrupted";
  if (event.type === "turn.completed" && event.payload.state === "cancelled") return "cancelled";
  return failure === null ? "completed" : "failed";
};

const isTerminalEvent = (event: ProviderRuntimeEvent): boolean =>
  event.type === "session.exited" ||
  event.type === "runtime.error" ||
  event.type === "turn.completed";

export function parseLeadPlan(output: string): ReadonlyArray<{
  title: string;
  brief: string;
  acceptanceCriteria: ReadonlyArray<string>;
  allowedPaths: ReadonlyArray<string>;
  verificationCommands: ReadonlyArray<string>;
  dependencyOrdinals: ReadonlyArray<number>;
}> | null {
  const fenced = /```json\s*([\s\S]*?)```/i.exec(output)?.[1] ?? output;
  try {
    const parsed: unknown = JSON.parse(fenced);
    if (!Array.isArray(parsed)) return null;
    return parsed.flatMap((value) => {
      if (!value || typeof value !== "object") return [];
      const item = value as Record<string, unknown>;
      if (typeof item.title !== "string" || typeof item.brief !== "string") return [];
      return [
        {
          title: item.title.trim(),
          brief: item.brief.trim(),
          acceptanceCriteria: Array.isArray(item.acceptanceCriteria)
            ? item.acceptanceCriteria.filter((entry): entry is string => typeof entry === "string")
            : [],
          allowedPaths: Array.isArray(item.allowedPaths)
            ? item.allowedPaths.filter((entry): entry is string => typeof entry === "string")
            : [],
          verificationCommands: Array.isArray(item.verificationCommands)
            ? item.verificationCommands.filter(
                (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
              )
            : [],
          dependencyOrdinals: Array.isArray(item.dependencyOrdinals)
            ? item.dependencyOrdinals.filter((entry): entry is number => Number.isInteger(entry))
            : [],
        },
      ];
    });
  } catch {
    return null;
  }
}

const make = Effect.gen(function* () {
  const provider = yield* ProviderService;
  const repository = yield* ProjectionTeamWorkflowRepository;
  const projectionSnapshotQuery = yield* ProjectionSnapshotQuery;
  const git = yield* GitVcsDriver;
  const processRunner = yield* ProcessRunner;
  const hostPlatform = yield* HostProcessPlatform;
  const crypto = yield* Crypto.Crypto;
  const makeId = (prefix: "run" | "artifact") =>
    crypto.randomUUIDv4.pipe(
      Effect.orDie,
      Effect.map((value) => `${prefix}_${value}` as never),
    );
  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  const outputByProviderThread = yield* Ref.make(new Map<string, string>());
  const appendTranscript = (
    run: TeamRun,
    kind:
      | "user-message"
      | "assistant-message"
      | "tool"
      | "approval"
      | "question"
      | "status"
      | "error",
    payload: unknown,
    createdAt: string,
  ) =>
    Effect.gen(function* () {
      const entries = yield* repository.listRunTranscript(run.id);
      yield* repository.appendRunTranscriptEntry({
        id: yield* makeId("artifact"),
        workflowId: run.workflowId,
        runId: run.id,
        sequence: entries.length,
        kind,
        payload,
        createdAt: createdAt as never,
      });
    });

  const launch: TeamRunCoordinatorShape["launch"] = ({ run, cwd, prompt }) =>
    Effect.gen(function* () {
      const providerThreadId = ThreadId.make(run.id);
      const startedAt = yield* nowIso;
      const capabilities = yield* provider.getCapabilities(run.profile.modelSelection.instanceId);
      if (
        run.profile.interactionMode === "plan" &&
        capabilities.team?.supportsPlanInteraction === false
      ) {
        return yield* new ProviderValidationError({
          operation: "TeamRunCoordinator.launch",
          issue: `Provider '${run.profile.modelSelection.instanceId}' does not support plan interaction.`,
        });
      }
      if (run.role === "executor") {
        const acquired = yield* repository.acquireWorkspaceLease(cwd, run.id, startedAt);
        if (!acquired) {
          yield* repository.upsertRun({
            ...run,
            status: "failed" as const,
            completedAt: startedAt,
            failure: `Workspace '${cwd}' is already leased by another executor run.`,
          });
          return yield* new ProviderValidationError({
            operation: "TeamRunCoordinator.launch",
            issue: `Workspace '${cwd}' is already leased by another executor run.`,
          });
        }
      }
      const starting = { ...run, status: "starting" as const, startedAt };
      yield* repository.upsertRun(starting);
      const session = yield* provider.startSession(providerThreadId, {
        threadId: providerThreadId,
        providerInstanceId: run.profile.modelSelection.instanceId,
        cwd,
        modelSelection: run.profile.modelSelection,
        runtimeMode: run.profile.runtimeMode,
      });
      const running = {
        ...starting,
        status: "running" as const,
        providerSessionThreadId: session.threadId,
      };
      yield* repository.upsertRun(running);
      yield* provider.sendTurn({
        threadId: session.threadId,
        input: prompt,
        attachments: [],
        modelSelection: run.profile.modelSelection,
        interactionMode: run.profile.interactionMode,
      });
      yield* appendTranscript(
        run,
        "user-message",
        { source: "orchestrator", text: prompt },
        startedAt,
      );
      return running;
    }).pipe(
      Effect.tapError((error) =>
        Effect.gen(function* () {
          yield* repository.upsertRun({
            ...run,
            status: "failed" as const,
            completedAt: yield* nowIso,
            failure: error.message,
          });
          if (run.role === "executor") {
            yield* repository.releaseWorkspaceLeaseByRunId(run.id);
          }
        }).pipe(Effect.ignore),
      ),
    );

  const launchNextExecutor: TeamRunCoordinatorShape["launchNextExecutor"] = (threadId) =>
    Effect.gen(function* () {
      const workflow = yield* repository.getWorkflowByThreadId(threadId);
      if (!workflow || workflow.status !== "running") return null;
      const workItems = yield* repository.listWorkItems(workflow.id);
      const byId = new Map(workItems.map((item) => [item.id, item]));
      const item = workItems
        .filter(
          (candidate) =>
            candidate.status === "ready" &&
            candidate.dependencyIds.every(
              (dependencyId) => byId.get(dependencyId)?.status === "approved",
            ),
        )
        .toSorted((left, right) => left.ordinal - right.ordinal)[0];
      if (!item) return null;
      const checkpointContext = yield* projectionSnapshotQuery
        .getThreadCheckpointContext(threadId)
        .pipe(Effect.orDie);
      const cwd = Option.match(checkpointContext, {
        onNone: () => null,
        onSome: (context) => context.worktreePath ?? context.workspaceRoot,
      });
      if (!cwd) {
        return yield* new ProviderValidationError({
          operation: "TeamRunCoordinator.launchNextExecutor",
          issue: `Thread '${threadId}' has no resolved workspace for executor work.`,
        });
      }
      const baseline = Option.getOrNull(checkpointContext);
      if (!baseline) return null;
      const run = {
        id: yield* makeId("run"),
        workflowId: workflow.id,
        workItemId: item.id,
        threadId,
        role: "executor" as const,
        profile: workflow.executorProfile,
        status: "queued" as const,
        providerSessionThreadId: null,
        inputArtifactIds: [],
        outputArtifactIds: [],
        startedAt: null,
        completedAt: null,
        failure: null,
      };
      yield* repository.upsertWorkItem({
        ...item,
        status: "implementing",
        activeRunId: run.id,
        updatedAt: yield* nowIso,
      });
      yield* repository.upsertRun(run);
      const artifacts = yield* repository.listArtifacts(workflow.id);
      yield* repository.appendArtifact({
        id: yield* makeId("artifact"),
        workflowId: workflow.id,
        workItemId: item.id,
        runId: run.id,
        kind: "workspace-baseline",
        version: artifacts.length,
        mediaType: "application/json",
        payload: {
          workspaceRoot: baseline.workspaceRoot,
          worktreePath: baseline.worktreePath,
          checkpoints: baseline.checkpoints,
          note: "Baseline captured before this executor run; existing user changes are never reverted automatically.",
        },
        createdAt: yield* nowIso,
      });
      const threadDetail = yield* projectionSnapshotQuery
        .getThreadDetailById(threadId)
        .pipe(Effect.orDie);
      const conversationHandoff = Option.match(threadDetail, {
        onNone: () => null,
        onSome: (thread) =>
          buildProviderSwitchContextHandoff({
            messages: thread.messages,
            currentMessageId: `team:${run.id}`,
            currentMessageText: `Execute the approved work item '${item.title}'.`,
          }),
      });
      if (conversationHandoff) {
        const handoffArtifacts = yield* repository.listArtifacts(workflow.id);
        yield* repository.appendArtifact({
          id: yield* makeId("artifact"),
          workflowId: workflow.id,
          workItemId: item.id,
          runId: run.id,
          kind: "conversation-handoff",
          version: handoffArtifacts.length,
          mediaType: "application/json",
          payload: {
            messageCount: conversationHandoff.messageCount,
            characterCount: conversationHandoff.characterCount,
            source: "parent-thread",
          },
          createdAt: yield* nowIso,
        });
      }
      return yield* launch({
        run,
        cwd,
        prompt: [
          ...(conversationHandoff ? [conversationHandoff.prompt] : []),
          "You are the executor for an approved Pathfinder team work item.",
          `Work item: ${item.title}`,
          `Brief: ${item.brief}`,
          `Acceptance criteria:\n${item.acceptanceCriteria.map((criterion) => `- ${criterion.text}`).join("\n")}`,
          item.allowedPaths.length > 0
            ? `Allowed paths:\n${item.allowedPaths.map((path) => `- ${path}`).join("\n")}`
            : "Allowed paths: follow the work item scope; avoid unrelated changes.",
          item.verificationCommands.length > 0
            ? `Approved verification commands:\n${item.verificationCommands.map((command) => `- ${command}`).join("\n")}`
            : "No server verification commands were approved for this work item.",
          "Implement the work, run relevant verification, and finish with changed files, verification results, criterion evidence, and unresolved risks.",
        ].join("\n\n"),
      });
    });

  const launchLeadPlanning: TeamRunCoordinatorShape["launchLeadPlanning"] = (threadId, goal) =>
    Effect.gen(function* () {
      const workflow = yield* repository.getWorkflowByThreadId(threadId);
      if (!workflow || workflow.status !== "planning") return null;
      const checkpoint = yield* projectionSnapshotQuery
        .getThreadCheckpointContext(threadId)
        .pipe(Effect.orDie);
      const cwd = Option.match(checkpoint, {
        onNone: () => null,
        onSome: (context) => context.worktreePath ?? context.workspaceRoot,
      });
      if (!cwd) return null;
      const run = {
        id: yield* makeId("run"),
        workflowId: workflow.id,
        workItemId: null,
        threadId,
        role: "lead" as const,
        profile: workflow.leadProfile,
        status: "queued" as const,
        providerSessionThreadId: null,
        inputArtifactIds: [],
        outputArtifactIds: [],
        startedAt: null,
        completedAt: null,
        failure: null,
      };
      yield* repository.upsertRun(run);
      return yield* launch({
        run,
        cwd,
        prompt: [
          "You are the lead planner for a Pathfinder team workflow.",
          `User goal: ${goal}`,
          "Return a concise implementation plan. Each work item must include a title, brief, acceptance criteria, allowed paths, and dependencies.",
          "End with a JSON array inside a ```json fence using keys: title, brief, acceptanceCriteria, allowedPaths, verificationCommands, dependencyOrdinals.",
        ].join("\n\n"),
      });
    });

  const messageRun: TeamRunCoordinatorShape["messageRun"] = (threadId, runId, message) =>
    Effect.gen(function* () {
      const run = yield* repository.getRunById(runId);
      if (!run || run.threadId !== threadId || !run.providerSessionThreadId) {
        return yield* new ProviderValidationError({
          operation: "TeamRunCoordinator.messageRun",
          issue: `Run '${runId}' is not an active child of thread '${threadId}'.`,
        });
      }
      const capabilities = yield* provider.getCapabilities(run.profile.modelSelection.instanceId);
      if (capabilities.team?.supportsRunMessaging === false) {
        return yield* new ProviderValidationError({
          operation: "TeamRunCoordinator.messageRun",
          issue: `Provider '${run.profile.modelSelection.instanceId}' does not support run messaging.`,
        });
      }
      yield* provider.sendTurn({
        threadId: ThreadId.make(run.providerSessionThreadId),
        input: message,
        attachments: [],
        modelSelection: run.profile.modelSelection,
        interactionMode: run.profile.interactionMode,
      });
      yield* appendTranscript(
        run,
        "user-message",
        { source: "user", text: message },
        yield* nowIso,
      );
      const artifacts = yield* repository.listArtifacts(run.workflowId);
      yield* repository.appendArtifact({
        id: yield* makeId("artifact"),
        workflowId: run.workflowId,
        workItemId: run.workItemId,
        runId: run.id,
        kind: "decision",
        version: artifacts.length,
        mediaType: "application/json",
        payload: { kind: "direct-user-message", message },
        createdAt: yield* nowIso,
      });
    });

  const interruptRun: TeamRunCoordinatorShape["interruptRun"] = (threadId, runId) =>
    Effect.gen(function* () {
      const run = yield* repository.getRunById(runId);
      if (!run || run.threadId !== threadId || !run.providerSessionThreadId) {
        return yield* new ProviderValidationError({
          operation: "TeamRunCoordinator.interruptRun",
          issue: `Run '${runId}' is not an active child of thread '${threadId}'.`,
        });
      }
      const capabilities = yield* provider.getCapabilities(run.profile.modelSelection.instanceId);
      if (capabilities.team?.supportsRunInterruption === false) {
        return yield* new ProviderValidationError({
          operation: "TeamRunCoordinator.interruptRun",
          issue: `Provider '${run.profile.modelSelection.instanceId}' does not support run interruption.`,
        });
      }
      yield* provider.interruptTurn({ threadId: ThreadId.make(run.providerSessionThreadId) });
    });
  const respondToApproval: TeamRunCoordinatorShape["respondToApproval"] = (
    threadId,
    runId,
    requestId,
    decision,
  ) =>
    Effect.gen(function* () {
      const run = yield* repository.getRunById(runId);
      if (!run?.providerSessionThreadId || run.threadId !== threadId)
        return yield* new ProviderValidationError({
          operation: "TeamRunCoordinator.respondToApproval",
          issue: `Run '${runId}' is not an active child of thread '${threadId}'.`,
        });
      yield* provider.respondToRequest({
        threadId: ThreadId.make(run.providerSessionThreadId),
        requestId: requestId as never,
        decision,
      });
    });
  const respondToUserInput: TeamRunCoordinatorShape["respondToUserInput"] = (
    threadId,
    runId,
    requestId,
    answers,
  ) =>
    Effect.gen(function* () {
      const run = yield* repository.getRunById(runId);
      if (!run?.providerSessionThreadId || run.threadId !== threadId)
        return yield* new ProviderValidationError({
          operation: "TeamRunCoordinator.respondToUserInput",
          issue: `Run '${runId}' is not an active child of thread '${threadId}'.`,
        });
      yield* provider.respondToUserInput({
        threadId: ThreadId.make(run.providerSessionThreadId),
        requestId: requestId as never,
        answers,
      });
    });

  const processEvent = (event: ProviderRuntimeEvent) =>
    Effect.gen(function* () {
      if (event.type === "content.delta" && event.payload.streamKind === "assistant_text") {
        yield* Ref.update(outputByProviderThread, (current) => {
          const next = new Map(current);
          next.set(event.threadId, `${next.get(event.threadId) ?? ""}${event.payload.delta}`);
          return next;
        });
        return;
      }
      const run = yield* repository.getRunByProviderSessionThreadId(event.threadId);
      if (!run) return;
      if (event.type === "thread.token-usage.updated") {
        const artifacts = yield* repository.listArtifacts(run.workflowId);
        yield* repository.appendArtifact({
          id: yield* makeId("artifact"),
          workflowId: run.workflowId,
          workItemId: run.workItemId,
          runId: run.id,
          kind: "usage-report",
          version: artifacts.length,
          mediaType: "application/json",
          payload: event.payload.usage,
          createdAt: event.createdAt,
        });
        return;
      }
      if (
        event.type === "item.started" ||
        event.type === "item.updated" ||
        event.type === "item.completed" ||
        event.type === "task.started" ||
        event.type === "task.progress" ||
        event.type === "task.completed" ||
        event.type === "hook.started" ||
        event.type === "hook.progress" ||
        event.type === "hook.completed" ||
        event.type === "tool.progress" ||
        event.type === "tool.summary"
      ) {
        yield* appendTranscript(
          run,
          "tool",
          {
            type: event.type,
            itemId: event.itemId ?? null,
            payload: event.payload,
          },
          event.createdAt,
        );
        const artifacts = yield* repository.listArtifacts(run.workflowId);
        yield* repository.appendArtifact({
          id: yield* makeId("artifact"),
          workflowId: run.workflowId,
          workItemId: run.workItemId,
          runId: run.id,
          kind: "run-event",
          version: artifacts.length,
          mediaType: "application/json",
          payload: {
            type: event.type,
            itemId: event.itemId ?? null,
            payload: event.payload,
          },
          createdAt: event.createdAt,
        });
        return;
      }
      if (event.type === "user-input.requested" || event.type === "request.opened") {
        yield* appendTranscript(run, "question", event.payload, event.createdAt);
        yield* repository.upsertRun({ ...run, status: "awaiting-provider-input" as const });
        const artifacts = yield* repository.listArtifacts(run.workflowId);
        yield* repository.appendArtifact({
          id: yield* makeId("artifact"),
          workflowId: run.workflowId,
          workItemId: run.workItemId,
          runId: run.id,
          kind: "decision",
          version: artifacts.length,
          mediaType: "application/json",
          payload: {
            state: "awaiting-user-response",
            role: run.role,
            providerInstanceId: run.profile.modelSelection.instanceId,
            requestId: event.requestId ?? null,
            request: event.payload,
          },
          createdAt: event.createdAt,
        });
        return;
      }
      if (event.type === "user-input.resolved" || event.type === "request.resolved") {
        yield* appendTranscript(
          run,
          "status",
          { type: event.type, payload: event.payload },
          event.createdAt,
        );
        yield* repository.upsertRun({ ...run, status: "running" as const });
        const artifacts = yield* repository.listArtifacts(run.workflowId);
        yield* repository.appendArtifact({
          id: yield* makeId("artifact"),
          workflowId: run.workflowId,
          workItemId: run.workItemId,
          runId: run.id,
          kind: "decision",
          version: artifacts.length,
          mediaType: "application/json",
          payload: {
            state: "resolved",
            requestId: event.requestId ?? null,
            resolution: event.payload,
          },
          createdAt: event.createdAt,
        });
        return;
      }
      if (!isTerminalEvent(event)) return;
      const failure = eventFailure(event);
      const settledStatus = terminalRunStatus(event, failure);
      const output = (yield* Ref.get(outputByProviderThread)).get(event.threadId) ?? "";
      if (output.trim()) {
        yield* appendTranscript(
          run,
          "assistant-message",
          { text: output.slice(-24_000) },
          event.createdAt,
        );
      }
      yield* repository.upsertRun({
        ...run,
        status: settledStatus,
        completedAt: event.createdAt,
        failure,
      });
      const existingArtifacts = yield* repository.listArtifacts(run.workflowId);
      const artifactId = yield* makeId("artifact");
      yield* repository.appendArtifact({
        id: artifactId,
        workflowId: run.workflowId,
        workItemId: run.workItemId,
        runId: run.id,
        kind:
          run.role === "reviewer"
            ? "review-report"
            : run.role === "executor"
              ? "implementation-report"
              : "plan",
        version: existingArtifacts.length,
        mediaType: "application/json",
        payload: {
          providerEvent: event,
          ...(output.trim() ? { assistantOutput: output.slice(-24_000) } : {}),
          settled: failure === null ? "completed" : "failed",
        },
        createdAt: event.createdAt,
      });
      if (failure !== null && run.workItemId !== null) {
        const [workflow, workItems] = yield* Effect.all([
          repository.getWorkflowByThreadId(run.threadId),
          repository.listWorkItems(run.workflowId),
        ]);
        if (workflow?.status === "running" || workflow?.status === "awaiting-final-review") {
          const failedItem = workItems.find((item) => item.id === run.workItemId);
          if (failedItem) {
            yield* repository.upsertWorkItem({
              ...failedItem,
              status: "failed",
              activeRunId: null,
              updatedAt: event.createdAt,
            });
          }
          yield* repository.upsertWorkflow({
            ...workflow,
            status: "paused",
            updatedAt: event.createdAt,
          });
        }
      }
      if (run.role === "executor" && run.workItemId !== null && failure === null) {
        const workItems = yield* repository.listWorkItems(run.workflowId);
        const item = workItems.find((candidate) => candidate.id === run.workItemId);
        if (item && item.status === "implementing") {
          const reviewRunId = yield* makeId("run");
          const workflow = yield* repository.getWorkflowByThreadId(run.threadId);
          if (!workflow) return;
          const reviewRun = {
            id: reviewRunId,
            workflowId: run.workflowId,
            workItemId: item.id,
            threadId: run.threadId,
            role: "reviewer" as const,
            profile: workflow.reviewerProfile,
            status: "queued" as const,
            providerSessionThreadId: null,
            inputArtifactIds: [artifactId],
            outputArtifactIds: [],
            startedAt: null,
            completedAt: null,
            failure: null,
          };
          yield* repository.upsertWorkItem({
            ...item,
            status: "awaiting-verification",
            activeRunId: reviewRun.id,
            updatedAt: event.createdAt,
          });
          yield* repository.upsertRun(reviewRun);
          const checkpointContext = yield* projectionSnapshotQuery
            .getThreadCheckpointContext(run.threadId)
            .pipe(Effect.orDie);
          const cwd = Option.match(checkpointContext, {
            onNone: () => null,
            onSome: (context) => context.worktreePath ?? context.workspaceRoot,
          });
          if (cwd) {
            const verificationStartedAt = yield* Clock.currentTimeMillis;
            const verificationResults = yield* Effect.forEach(
              item.verificationCommands,
              (command) => {
                const shell =
                  hostPlatform === "win32"
                    ? {
                        command: "cmd.exe",
                        args: ["/d", "/s", "/c", command],
                      }
                    : { command: "/bin/sh", args: ["-lc", command] };
                return processRunner
                  .run({
                    ...shell,
                    cwd,
                    timeout: "5 minutes",
                    maxOutputBytes: 64_000,
                    outputMode: "truncate",
                    timeoutBehavior: "timedOutResult",
                  })
                  .pipe(
                    Effect.map((result) => ({
                      command,
                      exitCode: result.code,
                      timedOut: result.timedOut,
                      stdout: result.stdout,
                      stderr: result.stderr,
                      stdoutTruncated: result.stdoutTruncated,
                      stderrTruncated: result.stderrTruncated,
                    })),
                    Effect.catch((cause) =>
                      Effect.succeed({
                        command,
                        exitCode: null,
                        timedOut: false,
                        stdout: "",
                        stderr: String(cause),
                        stdoutTruncated: false,
                        stderrTruncated: false,
                      }),
                    ),
                  );
              },
            );
            const [status, diffStat] = yield* Effect.all([
              git
                .execute({
                  operation: "TeamRunCoordinator.captureWorkspaceEvidence.status",
                  cwd,
                  args: ["status", "--short"],
                  maxOutputBytes: 16_000,
                })
                .pipe(Effect.orElseSucceed(() => null)),
              git
                .execute({
                  operation: "TeamRunCoordinator.captureWorkspaceEvidence.diffStat",
                  cwd,
                  args: ["diff", "--stat", "HEAD"],
                  maxOutputBytes: 16_000,
                })
                .pipe(Effect.orElseSucceed(() => null)),
            ]);
            const changedPaths =
              status?.stdout
                .split("\n")
                .map((line) => line.slice(3).trim())
                .filter(Boolean) ?? [];
            const scopeViolations =
              item.allowedPaths.length === 0
                ? []
                : changedPaths.filter(
                    (path) =>
                      !item.allowedPaths.some(
                        (allowedPath) => path === allowedPath || path.startsWith(`${allowedPath}/`),
                      ),
                  );
            const artifacts = yield* repository.listArtifacts(run.workflowId);
            yield* repository.appendArtifact({
              id: yield* makeId("artifact"),
              workflowId: run.workflowId,
              workItemId: item.id,
              runId: run.id,
              kind: "workspace-diff",
              version: artifacts.length,
              mediaType: "application/json",
              payload: {
                cwd,
                status: status ? status.stdout.slice(0, 16_000) : "Unavailable",
                diffStat: diffStat ? diffStat.stdout.slice(0, 16_000) : "Unavailable",
                note: "Captured after executor completion and before reviewer launch.",
              },
              createdAt: event.createdAt,
            });
            const verificationArtifacts = yield* repository.listArtifacts(run.workflowId);
            yield* repository.appendArtifact({
              id: yield* makeId("artifact"),
              workflowId: run.workflowId,
              workItemId: item.id,
              runId: run.id,
              kind: "verification-report",
              version: verificationArtifacts.length,
              mediaType: "application/json",
              payload: {
                source: "server-approved-commands",
                durationMs: (yield* Clock.currentTimeMillis) - verificationStartedAt,
                commands: verificationResults,
                passed:
                  verificationResults.every(
                    (result) => result.exitCode === 0 && !result.timedOut,
                  ) && scopeViolations.length === 0,
                changedPaths,
                scopeViolations,
                workspaceStatus: status ? status.stdout.slice(0, 16_000) : "Unavailable",
                diffStat: diffStat ? diffStat.stdout.slice(0, 16_000) : "Unavailable",
                executorReportedVerification: output.slice(-16_000),
                warning:
                  item.verificationCommands.length === 0
                    ? "No verification commands were approved in the plan."
                    : null,
              },
              createdAt: event.createdAt,
            });
            yield* repository.upsertWorkItem({
              ...item,
              status: "awaiting-review",
              activeRunId: reviewRun.id,
              updatedAt: event.createdAt,
            });
            yield* launch({
              run: reviewRun,
              cwd,
              prompt: [
                "You are the read-only reviewer for an approved work item.",
                `Work item: ${item.title}`,
                `Brief: ${item.brief}`,
                `Acceptance criteria:\n${item.acceptanceCriteria.map((criterion) => `- ${criterion.text}`).join("\n")}`,
                "Inspect the current workspace diff and the implementation report below.",
                `Actual workspace status:\n${status?.stdout.slice(0, 8_000) ?? "Unavailable"}`,
                `Actual diff summary:\n${diffStat?.stdout.slice(0, 8_000) ?? "Unavailable"}`,
                `Server verification:\n${verificationResults
                  .map(
                    (result) =>
                      `${result.command}: exit=${String(result.exitCode)} timedOut=${String(result.timedOut)}\n${result.stdout}\n${result.stderr}`,
                  )
                  .join("\n\n")
                  .slice(0, 16_000)}`,
                scopeViolations.length > 0
                  ? `Scope violations:\n${scopeViolations.map((path) => `- ${path}`).join("\n")}`
                  : "Scope check: no out-of-scope paths detected.",
                "Reply with the first line exactly: DECISION: approved | changes-requested | blocked.",
                "Then list criterion evidence and concrete repair instructions if needed.",
                `Implementation report:\n${output.slice(-16_000)}`,
              ].join("\n\n"),
            });
          }
        }
      }
      if (run.role === "executor") {
        yield* repository.releaseWorkspaceLeaseByRunId(run.id).pipe(Effect.ignore);
      }
      if (run.role === "reviewer" && run.workItemId !== null && failure === null) {
        const workflow = yield* repository.getWorkflowByThreadId(run.threadId);
        const workItems = yield* repository.listWorkItems(run.workflowId);
        const item = workItems.find((candidate) => candidate.id === run.workItemId);
        if (!workflow || !item || item.status !== "awaiting-review") return;
        const decision = /^\s*DECISION:\s*(approved|changes-requested|blocked)\b/im.exec(
          output,
        )?.[1];
        const artifacts = yield* repository.listArtifacts(run.workflowId);
        const verification = artifacts
          .filter(
            (candidate) =>
              candidate.workItemId === item.id && candidate.kind === "verification-report",
          )
          .toReversed()[0];
        const verificationPassed =
          typeof verification?.payload === "object" &&
          verification.payload !== null &&
          (verification.payload as { passed?: unknown }).passed === true;
        if (decision === "approved" && verificationPassed) {
          yield* repository.upsertWorkItem({
            ...item,
            status: "approved",
            activeRunId: null,
            updatedAt: event.createdAt,
          });
          const remaining = workItems.filter((candidate) => candidate.id !== item.id);
          if (remaining.every((candidate) => candidate.status === "approved")) {
            const finalReviewRun = {
              id: yield* makeId("run"),
              workflowId: workflow.id,
              workItemId: null,
              threadId: run.threadId,
              role: "lead" as const,
              profile: workflow.leadProfile,
              status: "queued" as const,
              providerSessionThreadId: null,
              inputArtifactIds: [artifactId],
              outputArtifactIds: [],
              startedAt: null,
              completedAt: null,
              failure: null,
            };
            yield* repository.upsertWorkflow({
              ...workflow,
              status: "awaiting-final-review",
              updatedAt: event.createdAt,
            });
            yield* repository.upsertRun(finalReviewRun);
            const checkpointContext = yield* projectionSnapshotQuery
              .getThreadCheckpointContext(run.threadId)
              .pipe(Effect.orDie);
            const cwd = Option.match(checkpointContext, {
              onNone: () => null,
              onSome: (context) => context.worktreePath ?? context.workspaceRoot,
            });
            if (cwd) {
              yield* launch({
                run: finalReviewRun,
                cwd,
                prompt: [
                  "You are the final lead reviewer for a completed team workflow.",
                  `Workflow: ${workflow.title}`,
                  "All work items have reviewer approval. Inspect the actual workspace and cumulative results.",
                  "Reply with the first line exactly: DECISION: approved | changes-requested | blocked.",
                  "Do not make edits; report any unresolved release risk.",
                ].join("\n\n"),
              });
            }
          } else {
            yield* launchNextExecutor(run.threadId);
          }
          return;
        }
        if (decision !== "changes-requested" || item.repairAttempt >= workflow.maxRepairAttempts) {
          yield* repository.upsertWorkItem({
            ...item,
            status: "blocked",
            activeRunId: null,
            updatedAt: event.createdAt,
          });
          return;
        }
        const repairRunId = yield* makeId("run");
        const repairRun = {
          id: repairRunId,
          workflowId: workflow.id,
          workItemId: item.id,
          threadId: run.threadId,
          role: "executor" as const,
          profile: workflow.executorProfile,
          status: "queued" as const,
          providerSessionThreadId: null,
          inputArtifactIds: [artifactId],
          outputArtifactIds: [],
          startedAt: null,
          completedAt: null,
          failure: null,
        };
        yield* repository.upsertWorkItem({
          ...item,
          status: "implementing",
          repairAttempt: item.repairAttempt + 1,
          activeRunId: repairRun.id,
          updatedAt: event.createdAt,
        });
        yield* repository.upsertRun(repairRun);
        const checkpointContext = yield* projectionSnapshotQuery
          .getThreadCheckpointContext(run.threadId)
          .pipe(Effect.orDie);
        const cwd = Option.match(checkpointContext, {
          onNone: () => null,
          onSome: (context) => context.worktreePath ?? context.workspaceRoot,
        });
        if (!cwd) return;
        yield* launch({
          run: repairRun,
          cwd,
          prompt: [
            "You are repairing a work item after review feedback.",
            `Work item: ${item.title}`,
            `Brief: ${item.brief}`,
            `Acceptance criteria:\n${item.acceptanceCriteria.map((criterion) => `- ${criterion.text}`).join("\n")}`,
            "Reviewer feedback follows. Fix only the requested scope, then report evidence and verification.",
            output.slice(-16_000),
          ].join("\n\n"),
        });
      }
      if (run.role === "lead" && failure === null) {
        const workflow = yield* repository.getWorkflowByThreadId(run.threadId);
        if (!workflow) return;
        if (workflow.status === "planning") {
          const plan = parseLeadPlan(output);
          if (!plan || plan.length === 0) {
            const artifacts = yield* repository.listArtifacts(workflow.id);
            yield* repository.appendArtifact({
              id: yield* makeId("artifact"),
              workflowId: workflow.id,
              workItemId: null,
              runId: run.id,
              kind: "decision",
              version: artifacts.length,
              mediaType: "application/json",
              payload: {
                type: "team.plan.failed",
                retryable: true,
                message: "Lead output did not contain a valid structured plan.",
                rawOutput: output.slice(-24_000),
              },
              createdAt: event.createdAt,
            });
            yield* repository.upsertWorkflow({
              ...workflow,
              status: "paused",
              updatedAt: event.createdAt,
            });
            return;
          }
          const workItems = plan.map((entry, ordinal) => ({
            id: `work_${run.id}_${ordinal}` as never,
            workflowId: workflow.id,
            ordinal,
            title: entry.title,
            brief: entry.brief,
            acceptanceCriteria: entry.acceptanceCriteria.map((text, index) => ({
              id: `criterion_${ordinal}_${index}`,
              text,
              required: true,
            })),
            allowedPaths: entry.allowedPaths,
            verificationCommands: entry.verificationCommands,
            dependencyIds: entry.dependencyOrdinals
              .filter((dependency) => dependency >= 0 && dependency < ordinal)
              .map((dependency) => `work_${run.id}_${dependency}` as never),
            status: "draft" as const,
            activeRunId: null,
            repairAttempt: 0,
            createdAt: event.createdAt,
            updatedAt: event.createdAt,
          }));
          yield* Effect.forEach(workItems, repository.upsertWorkItem, { discard: true });
          yield* repository.upsertWorkflow({
            ...workflow,
            status: "awaiting-user-approval",
            updatedAt: event.createdAt,
          });
          return;
        }
        if (workflow.status !== "awaiting-final-review") return;
        const decision = /^\s*DECISION:\s*(approved|changes-requested|blocked)\b/im.exec(
          output,
        )?.[1];
        yield* repository.upsertWorkflow({
          ...workflow,
          status: decision === "approved" ? "completed" : "paused",
          updatedAt: event.createdAt,
          completedAt: decision === "approved" ? event.createdAt : null,
        });
      }
    });

  const reconcile = Effect.gen(function* () {
    const [activeRuns, sessions] = yield* Effect.all([
      repository.listActiveRuns(),
      provider.listSessions(),
    ]);
    const liveThreadIds = new Set(sessions.map((session) => session.threadId));
    const reconciledAt = yield* nowIso;
    yield* Effect.forEach(
      activeRuns.filter(
        (run) =>
          run.providerSessionThreadId === null ||
          !liveThreadIds.has(ThreadId.make(run.providerSessionThreadId)),
      ),
      (run) =>
        Effect.gen(function* () {
          yield* repository.upsertRun({
            ...run,
            status: "interrupted",
            completedAt: reconciledAt,
            failure: "Provider session was not active after server restart.",
          });
          yield* repository.releaseWorkspaceLeaseByRunId(run.id);
          if (run.workItemId !== null) {
            const workItems = yield* repository.listWorkItems(run.workflowId);
            const item = workItems.find((candidate) => candidate.id === run.workItemId);
            if (item && !["approved", "cancelled", "failed"].includes(item.status)) {
              yield* repository.upsertWorkItem({
                ...item,
                status: "blocked",
                activeRunId: null,
                updatedAt: reconciledAt,
              });
            }
          }
        }),
      { discard: true },
    );
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Failed to reconcile team runs during startup", { cause }),
    ),
  );

  const start: TeamRunCoordinatorShape["start"] = () =>
    reconcile.pipe(
      Effect.andThen(Effect.forkDetach(Stream.runForEach(provider.streamEvents, processEvent))),
      Effect.asVoid,
    );

  return {
    launch,
    launchNextExecutor,
    launchLeadPlanning,
    messageRun,
    interruptRun,
    respondToApproval,
    respondToUserInput,
    start,
  } satisfies TeamRunCoordinatorShape;
});

export const TeamRunCoordinatorLive = Layer.effect(TeamRunCoordinator, make);
