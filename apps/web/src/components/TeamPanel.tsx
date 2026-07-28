import type {
  ModelSelection,
  ProviderInteractionMode,
  RuntimeMode,
  ScopedThreadRef,
  TeamWorkItem,
} from "@t3tools/contracts";
import { Bot, CheckCircle2, Circle, RefreshCw, Wrench } from "lucide-react";
import { useEffect, useState } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { teamEnvironment } from "~/state/team";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { randomHex } from "~/lib/utils";

type PendingRunInteractionPayload = {
  readonly requestId?: string | null;
  readonly request?: {
    readonly questions?: ReadonlyArray<{
      readonly id: string;
      readonly header: string;
      readonly question: string;
      readonly options?: ReadonlyArray<{ readonly label: string; readonly description: string }>;
      readonly multiSelect?: boolean;
    }>;
  };
};

function usageTokenCount(payload: unknown): number {
  if (!payload || typeof payload !== "object") return 0;
  const usage = payload as {
    totalTokens?: unknown;
    inputTokens?: unknown;
    outputTokens?: unknown;
  };
  if (typeof usage.totalTokens === "number") return usage.totalTokens;
  return (
    (typeof usage.inputTokens === "number" ? usage.inputTokens : 0) +
    (typeof usage.outputTokens === "number" ? usage.outputTokens : 0)
  );
}

export function TeamPanel({
  threadRef,
  modelSelection,
  runtimeMode,
  interactionMode,
}: {
  threadRef: ScopedThreadRef;
  modelSelection: ModelSelection;
  runtimeMode: RuntimeMode;
  interactionMode: ProviderInteractionMode;
}) {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [goal, setGoal] = useState("");
  const [runMessage, setRunMessage] = useState("");
  const [runAnswers, setRunAnswers] = useState<Record<string, string>>({});
  const [planDraft, setPlanDraft] = useState<ReadonlyArray<TeamWorkItem> | null>(null);
  const [leadModel, setLeadModel] = useState(modelSelection.model);
  const [leadInstanceId, setLeadInstanceId] = useState(modelSelection.instanceId);
  const [executorModel, setExecutorModel] = useState(modelSelection.model);
  const [executorInstanceId, setExecutorInstanceId] = useState(modelSelection.instanceId);
  const [reviewerModel, setReviewerModel] = useState(modelSelection.model);
  const [reviewerInstanceId, setReviewerInstanceId] = useState(modelSelection.instanceId);
  const [maxRepairAttempts, setMaxRepairAttempts] = useState(2);
  const createWorkflow = useAtomCommand(teamEnvironment.create, { reportFailure: false });
  const approvePlan = useAtomCommand(teamEnvironment.approvePlan, { reportFailure: false });
  const messageRun = useAtomCommand(teamEnvironment.messageRun, { reportFailure: false });
  const pauseWorkflow = useAtomCommand(teamEnvironment.pause, { reportFailure: false });
  const resumeWorkflow = useAtomCommand(teamEnvironment.resume, { reportFailure: false });
  const cancelWorkflow = useAtomCommand(teamEnvironment.cancel, { reportFailure: false });
  const interruptRun = useAtomCommand(teamEnvironment.interruptRun, { reportFailure: false });
  const respondRunApproval = useAtomCommand(teamEnvironment.respondRunApproval, {
    reportFailure: false,
  });
  const respondRunUserInput = useAtomCommand(teamEnvironment.respondRunUserInput, {
    reportFailure: false,
  });
  const retryWorkItem = useAtomCommand(teamEnvironment.retryWorkItem, {
    reportFailure: false,
  });
  const workflow = useEnvironmentQuery(
    teamEnvironment.workflow({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  useEffect(() => {
    const interval = window.setInterval(workflow.refresh, 2_000);
    return () => window.clearInterval(interval);
  }, [workflow.refresh]);

  if (workflow.isPending) {
    return <div className="p-4 text-sm text-muted-foreground">Loading team workflow…</div>;
  }
  if (workflow.error) {
    return (
      <div className="space-y-3 p-4 text-sm">
        <p className="text-destructive">{workflow.error}</p>
        <Button size="sm" variant="outline" onClick={workflow.refresh}>
          Retry
        </Button>
      </div>
    );
  }
  if (!workflow.data) {
    const create = () => {
      const trimmedGoal = goal.trim();
      if (!trimmedGoal) return;
      const now = new Date().toISOString();
      const id = `${Date.now().toString(36)}${randomHex(8)}`;
      const profile = (role: "lead" | "executor" | "reviewer") => {
        const selected =
          role === "lead"
            ? { model: leadModel, instanceId: leadInstanceId }
            : role === "executor"
              ? { model: executorModel, instanceId: executorInstanceId }
              : { model: reviewerModel, instanceId: reviewerInstanceId };
        return {
          id: `agent_${role}_${id}`,
          name: role === "lead" ? "Lead" : role === "executor" ? "Executor" : "Reviewer",
          role,
          modelSelection: selected as ModelSelection,
          runtimeMode: role === "executor" ? runtimeMode : ("approval-required" as const),
          interactionMode: role === "lead" ? ("plan" as const) : interactionMode,
          toolPolicy: role === "executor" ? ("workspace-write" as const) : ("read-only" as const),
          instructions: "",
        };
      };
      void createWorkflow({
        environmentId: threadRef.environmentId,
        input: {
          workflow: {
            id: `team_${id}`,
            threadId: threadRef.threadId,
            title: trimmedGoal.slice(0, 96),
            status: "planning",
            leadProfile: profile("lead"),
            executorProfile: profile("executor"),
            reviewerProfile: profile("reviewer"),
            maxRepairAttempts,
            createdAt: now,
            updatedAt: now,
            completedAt: null,
          },
          plan: {
            id: `artifact_plan_${id}`,
            workflowId: `team_${id}`,
            workItemId: null,
            runId: null,
            kind: "plan",
            version: 0,
            mediaType: "text/markdown",
            payload: trimmedGoal,
            createdAt: now,
          },
        },
      });
    };
    return (
      <div className="space-y-2 p-5">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Bot className="size-4" /> Team workflow
        </div>
        <p className="text-sm leading-6 text-muted-foreground">
          Give the lead a concrete goal. It will propose bounded tasks for your approval, then an
          executor and reviewer will work through them in isolated provider sessions.
        </p>
        <Textarea
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          placeholder="Describe the feature or fix the team should deliver…"
          className="min-h-28 resize-y"
        />
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Role models
          </p>
          {(
            [
              ["Lead", leadInstanceId, setLeadInstanceId, leadModel, setLeadModel],
              [
                "Executor",
                executorInstanceId,
                setExecutorInstanceId,
                executorModel,
                setExecutorModel,
              ],
              [
                "Reviewer",
                reviewerInstanceId,
                setReviewerInstanceId,
                reviewerModel,
                setReviewerModel,
              ],
            ] as const
          ).map(([label, instanceId, setInstanceId, selectedModel, setSelectedModel]) => (
            <div key={label} className="grid grid-cols-[72px_1fr_1fr] gap-2">
              <span className="self-center text-xs text-muted-foreground">{label}</span>
              <Input
                value={instanceId}
                onChange={(event) =>
                  setInstanceId(event.target.value as ModelSelection["instanceId"])
                }
                aria-label={`${label} provider instance`}
              />
              <Input
                value={selectedModel}
                onChange={(event) => setSelectedModel(event.target.value)}
                aria-label={`${label} model`}
              />
            </div>
          ))}
          <label className="grid grid-cols-[144px_96px] items-center gap-2 pt-1 text-xs text-muted-foreground">
            Maximum repair cycles
            <Input
              type="number"
              min={0}
              max={10}
              value={maxRepairAttempts}
              onChange={(event) =>
                setMaxRepairAttempts(Math.min(10, Math.max(0, Number(event.target.value) || 0)))
              }
              aria-label="Maximum repair cycles"
            />
          </label>
        </div>
        <Button
          size="sm"
          onClick={create}
          disabled={
            !goal.trim() ||
            !leadInstanceId.trim() ||
            !leadModel.trim() ||
            !executorInstanceId.trim() ||
            !executorModel.trim() ||
            !reviewerInstanceId.trim() ||
            !reviewerModel.trim()
          }
        >
          Ask lead to plan
        </Button>
      </div>
    );
  }

  const snapshot = workflow.data;
  const selectedRun = snapshot.runs.find((run) => run.id === selectedRunId) ?? null;
  const selectedRunDetail = useEnvironmentQuery(
    teamEnvironment.runDetail({
      environmentId: threadRef.environmentId,
      input: selectedRun
        ? { threadId: threadRef.threadId, runId: selectedRun.id }
        : { threadId: threadRef.threadId, runId: "run_missing" as never },
    }),
  );
  const pendingRunInteraction = selectedRun
    ? snapshot.artifacts
        .filter((artifact) => artifact.runId === selectedRun.id && artifact.kind === "decision")
        .toReversed()
        .at(0)
    : null;
  const hasPendingRunInteraction =
    pendingRunInteraction &&
    typeof pendingRunInteraction.payload === "object" &&
    pendingRunInteraction.payload !== null &&
    (pendingRunInteraction.payload as { state?: unknown }).state === "awaiting-user-response";
  const pendingPayload =
    hasPendingRunInteraction &&
    typeof pendingRunInteraction.payload === "object" &&
    pendingRunInteraction.payload !== null
      ? (pendingRunInteraction.payload as PendingRunInteractionPayload)
      : null;
  const pendingQuestions = pendingPayload?.request?.questions ?? [];
  const pendingRequestId =
    typeof pendingPayload?.requestId === "string" ? pendingPayload.requestId : null;
  const completed = snapshot.workItems.filter((item) => item.status === "approved").length;
  const reportedTokens = snapshot.artifacts
    .filter((artifact) => artifact.kind === "usage-report")
    .reduce((total, artifact) => total + usageTokenCount(artifact.payload), 0);
  const approvalItems = planDraft ?? snapshot.workItems;
  const updateApprovalItem = (itemId: string, update: Partial<TeamWorkItem>) =>
    setPlanDraft(approvalItems.map((item) => (item.id === itemId ? { ...item, ...update } : item)));
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between border-b px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">{snapshot.workflow.title}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {snapshot.workflow.status} · {completed}/{snapshot.workItems.length} tasks approved
            {reportedTokens > 0 ? ` · ${reportedTokens.toLocaleString()} reported tokens` : ""}
          </p>
        </div>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Refresh team workflow"
          onClick={workflow.refresh}
        >
          <RefreshCw className="size-4" />
        </Button>
      </header>
      <div className="flex items-center gap-2 border-b px-4 py-2">
        {snapshot.workflow.status === "running" ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void pauseWorkflow({
                environmentId: threadRef.environmentId,
                input: { threadId: threadRef.threadId },
              })
            }
          >
            Pause
          </Button>
        ) : null}
        {snapshot.workflow.status === "paused" ? (
          <Button
            size="sm"
            onClick={() =>
              void resumeWorkflow({
                environmentId: threadRef.environmentId,
                input: { threadId: threadRef.threadId },
              })
            }
          >
            Resume
          </Button>
        ) : null}
        {!["completed", "cancelled", "failed"].includes(snapshot.workflow.status) ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            onClick={() =>
              void cancelWorkflow({
                environmentId: threadRef.environmentId,
                input: { threadId: threadRef.threadId },
              })
            }
          >
            Cancel
          </Button>
        ) : null}
      </div>
      {snapshot.workflow.status === "awaiting-user-approval" ? (
        <div className="space-y-3 border-b bg-muted/30 px-4 py-3">
          <p className="mb-2 text-xs text-muted-foreground">
            Review and edit the proposed work. Verification commands run only after you approve this
            plan.
          </p>
          {approvalItems.map((item) => (
            <div key={item.id} className="space-y-2 rounded-lg border bg-background p-3">
              <Input
                value={item.title}
                onChange={(event) => updateApprovalItem(item.id, { title: event.target.value })}
                aria-label={`Task ${item.ordinal + 1} title`}
              />
              <Textarea
                value={item.brief}
                onChange={(event) => updateApprovalItem(item.id, { brief: event.target.value })}
                aria-label={`Task ${item.ordinal + 1} brief`}
                className="min-h-16"
              />
              <Textarea
                value={item.acceptanceCriteria.map((criterion) => criterion.text).join("\n")}
                onChange={(event) =>
                  updateApprovalItem(item.id, {
                    acceptanceCriteria: event.target.value
                      .split("\n")
                      .map((text) => text.trim())
                      .filter(Boolean)
                      .map((text, index) => ({
                        id: `criterion_${item.ordinal}_${index}`,
                        text,
                        required: true,
                      })),
                  })
                }
                placeholder="Acceptance criteria, one per line"
                className="min-h-20"
              />
              <Input
                value={item.allowedPaths.join(", ")}
                onChange={(event) =>
                  updateApprovalItem(item.id, {
                    allowedPaths: event.target.value
                      .split(",")
                      .map((path) => path.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Allowed paths, comma separated"
              />
              <Textarea
                value={item.verificationCommands.join("\n")}
                onChange={(event) =>
                  updateApprovalItem(item.id, {
                    verificationCommands: event.target.value
                      .split("\n")
                      .map((command) => command.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Approved verification commands, one per line"
                className="min-h-16 font-mono text-xs"
              />
            </div>
          ))}
          <Button
            size="sm"
            onClick={() =>
              void approvePlan({
                environmentId: threadRef.environmentId,
                input: {
                  threadId: threadRef.threadId,
                  workItems: approvalItems.map((item) => ({
                    ...item,
                    status: "ready" as const,
                  })),
                },
              })
            }
          >
            Approve plan and start work
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {snapshot.workItems.map((item) => {
          const done = item.status === "approved";
          const repairing = item.status === "changes-requested";
          return (
            <article key={item.id} className="rounded-lg border bg-card p-3">
              <div className="flex items-start gap-2">
                {done ? (
                  <CheckCircle2 className="mt-0.5 size-4 text-emerald-500" />
                ) : repairing ? (
                  <Wrench className="mt-0.5 size-4 text-amber-500" />
                ) : (
                  <Circle className="mt-0.5 size-4 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {item.ordinal + 1}. {item.title}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.brief}</p>
                  <p className="mt-2 text-xs capitalize text-muted-foreground">
                    {item.status.replaceAll("-", " ")}
                    {item.repairAttempt > 0 ? ` · repair ${item.repairAttempt}` : ""}
                  </p>
                  {["blocked", "failed", "changes-requested"].includes(item.status) ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      onClick={() =>
                        void retryWorkItem({
                          environmentId: threadRef.environmentId,
                          input: {
                            threadId: threadRef.threadId,
                            workItemId: item.id,
                          },
                        })
                      }
                    >
                      Retry task
                    </Button>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
        {snapshot.runs.length > 0 ? (
          <section className="mt-5 border-t pt-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Child runs
            </h3>
            <div className="space-y-2">
              {snapshot.runs.map((run) => (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => setSelectedRunId(run.id)}
                  className="w-full rounded-lg border bg-card px-3 py-2 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium capitalize">{run.role}</span>
                    <span className="text-xs capitalize text-muted-foreground">
                      {run.status.replaceAll("-", " ")}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-muted-foreground">
                    {run.profile.name} · {run.profile.modelSelection.model}
                  </p>
                  {run.failure ? (
                    <p className="mt-1 text-xs text-destructive">{run.failure}</p>
                  ) : null}
                </button>
              ))}
            </div>
          </section>
        ) : null}
        {snapshot.artifacts.length > 0 ? (
          <section className="mt-5 border-t pt-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Evidence
            </h3>
            <div className="space-y-2">
              {snapshot.artifacts
                .slice(-8)
                .toReversed()
                .map((artifact) => (
                  <article key={artifact.id} className="rounded-lg border bg-card px-3 py-2">
                    <p className="text-xs font-medium capitalize">
                      {artifact.kind.replaceAll("-", " ")}
                    </p>
                    <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">
                      {typeof artifact.payload === "string"
                        ? artifact.payload
                        : JSON.stringify(artifact.payload, null, 2)}
                    </pre>
                  </article>
                ))}
            </div>
          </section>
        ) : null}
        {selectedRun ? (
          <section className="mt-5 space-y-3 border-t pt-4">
            <div>
              <h3 className="text-sm font-semibold capitalize">
                {selectedRun.role} run · {selectedRun.profile.modelSelection.model}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Direct messages remain scoped to this child run and do not alter the parent thread.
              </p>
            </div>
            {hasPendingRunInteraction ? (
              <article className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
                <p className="text-sm font-medium">Child run needs your input</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  This provider-native request is scoped to the {selectedRun.role} run. Its details
                  are preserved below; use the run message box to provide your decision or answer.
                </p>
                {pendingQuestions.length > 0 ? (
                  <div className="mt-3 space-y-3">
                    {pendingQuestions.map((question) => (
                      <label key={question.id} className="block space-y-1">
                        <span className="text-xs font-medium">{question.header}</span>
                        <span className="block text-xs text-muted-foreground">
                          {question.question}
                        </span>
                        {question.options && question.options.length > 0 ? (
                          <select
                            className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                            value={runAnswers[question.id] ?? ""}
                            onChange={(event) =>
                              setRunAnswers((current) => ({
                                ...current,
                                [question.id]: event.target.value,
                              }))
                            }
                          >
                            <option value="">Select an answer</option>
                            {question.options.map((option) => (
                              <option key={option.label} value={option.label}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Input
                            value={runAnswers[question.id] ?? ""}
                            onChange={(event) =>
                              setRunAnswers((current) => ({
                                ...current,
                                [question.id]: event.target.value,
                              }))
                            }
                            placeholder="Your answer"
                          />
                        )}
                      </label>
                    ))}
                    <Button
                      size="sm"
                      disabled={
                        pendingRequestId === null ||
                        pendingQuestions.some((question) => !runAnswers[question.id]?.trim())
                      }
                      onClick={() => {
                        if (pendingRequestId === null) return;
                        void respondRunUserInput({
                          environmentId: threadRef.environmentId,
                          input: {
                            threadId: threadRef.threadId,
                            runId: selectedRun.id,
                            requestId: pendingRequestId,
                            answers: Object.fromEntries(
                              pendingQuestions.map((question) => [
                                question.id,
                                runAnswers[question.id]?.trim() ?? "",
                              ]),
                            ),
                          },
                        });
                        setRunAnswers({});
                      }}
                    >
                      Submit answers
                    </Button>
                  </div>
                ) : pendingRequestId !== null ? (
                  <div className="mt-3 flex gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        void respondRunApproval({
                          environmentId: threadRef.environmentId,
                          input: {
                            threadId: threadRef.threadId,
                            runId: selectedRun.id,
                            requestId: pendingRequestId,
                            decision: "accept",
                          },
                        })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void respondRunApproval({
                          environmentId: threadRef.environmentId,
                          input: {
                            threadId: threadRef.threadId,
                            runId: selectedRun.id,
                            requestId: pendingRequestId,
                            decision: "decline",
                          },
                        })
                      }
                    >
                      Decline
                    </Button>
                  </div>
                ) : null}
              </article>
            ) : null}
            {snapshot.artifacts
              .filter((artifact) => artifact.runId === selectedRun.id)
              .map((artifact) => (
                <pre
                  key={artifact.id}
                  className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-xs"
                >
                  {typeof artifact.payload === "string"
                    ? artifact.payload
                    : JSON.stringify(artifact.payload, null, 2)}
                </pre>
              ))}
            {selectedRunDetail.data?.transcript.length ? (
              <div className="space-y-2 rounded-lg border bg-background p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Child transcript
                </p>
                {selectedRunDetail.data.transcript.map((entry) => (
                  <article key={entry.id} className="rounded-md bg-muted/60 p-2 text-xs">
                    <p className="font-medium capitalize text-foreground">
                      {entry.kind.replaceAll("-", " ")}
                    </p>
                    <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-muted-foreground">
                      {typeof entry.payload === "string"
                        ? entry.payload
                        : JSON.stringify(entry.payload, null, 2)}
                    </pre>
                  </article>
                ))}
              </div>
            ) : null}
            <Textarea
              value={runMessage}
              onChange={(event) => setRunMessage(event.target.value)}
              placeholder="Send a follow-up to this run…"
              className="min-h-20"
            />
            <Button
              size="sm"
              disabled={!runMessage.trim() || !selectedRun.providerSessionThreadId}
              onClick={() => {
                const message = runMessage.trim();
                if (!message) return;
                void messageRun({
                  environmentId: threadRef.environmentId,
                  input: { threadId: threadRef.threadId, runId: selectedRun.id, message },
                });
                setRunMessage("");
              }}
            >
              Send to child run
            </Button>
            {selectedRun.status === "running" ||
            selectedRun.status === "awaiting-provider-input" ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void interruptRun({
                    environmentId: threadRef.environmentId,
                    input: { threadId: threadRef.threadId, runId: selectedRun.id },
                  })
                }
              >
                Interrupt run
              </Button>
            ) : null}
          </section>
        ) : null}
      </div>
    </section>
  );
}
