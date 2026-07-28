import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection, ProviderInteractionMode, RuntimeMode } from "./orchestration.ts";

const TeamId = TrimmedNonEmptyString.check(Schema.isPattern(/^team_[a-zA-Z0-9_-]+$/));
const WorkItemId = TrimmedNonEmptyString.check(Schema.isPattern(/^work_[a-zA-Z0-9_-]+$/));
const RunId = TrimmedNonEmptyString.check(Schema.isPattern(/^run_[a-zA-Z0-9_-]+$/));
const ArtifactId = TrimmedNonEmptyString.check(Schema.isPattern(/^artifact_[a-zA-Z0-9_-]+$/));
const AgentProfileId = TrimmedNonEmptyString.check(Schema.isPattern(/^agent_[a-zA-Z0-9_-]+$/));

export const TeamRole = Schema.Literals(["lead", "executor", "reviewer"]);
export type TeamRole = typeof TeamRole.Type;
export const TeamWorkflowStatus = Schema.Literals([
  "draft",
  "planning",
  "awaiting-user-approval",
  "running",
  "awaiting-final-review",
  "completed",
  "paused",
  "cancelled",
  "failed",
]);
export type TeamWorkflowStatus = typeof TeamWorkflowStatus.Type;
export const TeamWorkItemStatus = Schema.Literals([
  "draft",
  "ready",
  "blocked",
  "implementing",
  "awaiting-verification",
  "awaiting-review",
  "changes-requested",
  "approved",
  "cancelled",
  "failed",
]);
export type TeamWorkItemStatus = typeof TeamWorkItemStatus.Type;
export const TeamRunStatus = Schema.Literals([
  "queued",
  "starting",
  "running",
  "awaiting-provider-input",
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);
export type TeamRunStatus = typeof TeamRunStatus.Type;
export const TeamArtifactKind = Schema.Literals([
  "user-goal",
  "conversation-handoff",
  "plan",
  "work-item-brief",
  "acceptance-criteria",
  "implementation-report",
  "verification-report",
  "review-report",
  "repair-instructions",
  "workspace-baseline",
  "workspace-diff",
  "decision",
  "usage-report",
  "run-event",
]);
export type TeamArtifactKind = typeof TeamArtifactKind.Type;

export const TeamAcceptanceCriterion = Schema.Struct({
  id: TrimmedNonEmptyString,
  text: TrimmedNonEmptyString,
  required: Schema.Boolean,
});
export type TeamAcceptanceCriterion = typeof TeamAcceptanceCriterion.Type;

export const TeamAgentProfile = Schema.Struct({
  id: AgentProfileId,
  name: TrimmedNonEmptyString,
  role: TeamRole,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  toolPolicy: Schema.Literals(["read-only", "workspace-write", "inherit-thread"]),
  instructions: Schema.String,
});
export type TeamAgentProfile = typeof TeamAgentProfile.Type;

export const TeamWorkflow = Schema.Struct({
  id: TeamId,
  threadId: ThreadId,
  title: TrimmedNonEmptyString,
  status: TeamWorkflowStatus,
  leadProfile: TeamAgentProfile,
  executorProfile: TeamAgentProfile,
  reviewerProfile: TeamAgentProfile,
  maxRepairAttempts: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
});
export type TeamWorkflow = typeof TeamWorkflow.Type;

export const TeamWorkItem = Schema.Struct({
  id: WorkItemId,
  workflowId: TeamId,
  ordinal: NonNegativeInt,
  title: TrimmedNonEmptyString,
  brief: TrimmedNonEmptyString,
  acceptanceCriteria: Schema.Array(TeamAcceptanceCriterion),
  allowedPaths: Schema.Array(TrimmedNonEmptyString),
  verificationCommands: Schema.Array(TrimmedNonEmptyString),
  dependencyIds: Schema.Array(WorkItemId),
  status: TeamWorkItemStatus,
  activeRunId: Schema.NullOr(RunId),
  repairAttempt: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type TeamWorkItem = typeof TeamWorkItem.Type;

export const TeamRun = Schema.Struct({
  id: RunId,
  workflowId: TeamId,
  workItemId: Schema.NullOr(WorkItemId),
  threadId: ThreadId,
  role: TeamRole,
  profile: TeamAgentProfile,
  status: TeamRunStatus,
  providerSessionThreadId: Schema.NullOr(TrimmedNonEmptyString),
  inputArtifactIds: Schema.Array(ArtifactId),
  outputArtifactIds: Schema.Array(ArtifactId),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  failure: Schema.NullOr(TrimmedNonEmptyString),
});
export type TeamRun = typeof TeamRun.Type;

export const TeamArtifact = Schema.Struct({
  id: ArtifactId,
  workflowId: TeamId,
  workItemId: Schema.NullOr(WorkItemId),
  runId: Schema.NullOr(RunId),
  kind: TeamArtifactKind,
  version: NonNegativeInt,
  mediaType: Schema.Literals(["application/json", "text/markdown"]),
  payload: Schema.Unknown,
  createdAt: IsoDateTime,
});
export type TeamArtifact = typeof TeamArtifact.Type;

/** The complete durable team view shown beside a parent conversation. */
export const TeamWorkflowSnapshot = Schema.Struct({
  workflow: TeamWorkflow,
  workItems: Schema.Array(TeamWorkItem),
  runs: Schema.Array(TeamRun),
  artifacts: Schema.Array(TeamArtifact),
});
export type TeamWorkflowSnapshot = typeof TeamWorkflowSnapshot.Type;

export const TeamRunTranscriptEntryKind = Schema.Literals([
  "user-message",
  "assistant-message",
  "reasoning",
  "tool",
  "approval",
  "question",
  "status",
  "error",
]);
export type TeamRunTranscriptEntryKind = typeof TeamRunTranscriptEntryKind.Type;

export const TeamRunTranscriptEntry = Schema.Struct({
  id: ArtifactId,
  workflowId: TeamId,
  runId: RunId,
  sequence: NonNegativeInt,
  kind: TeamRunTranscriptEntryKind,
  payload: Schema.Unknown,
  createdAt: IsoDateTime,
});
export type TeamRunTranscriptEntry = typeof TeamRunTranscriptEntry.Type;

export const TeamRunDetail = Schema.Struct({
  run: TeamRun,
  transcript: Schema.Array(TeamRunTranscriptEntry),
});
export type TeamRunDetail = typeof TeamRunDetail.Type;

export const TeamGetWorkflowInput = Schema.Struct({ threadId: ThreadId });
export type TeamGetWorkflowInput = typeof TeamGetWorkflowInput.Type;

export const TeamGetRunDetailInput = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
});
export type TeamGetRunDetailInput = typeof TeamGetRunDetailInput.Type;

export const TeamCreateWorkflowInput = Schema.Struct({
  workflow: TeamWorkflow,
  plan: TeamArtifact,
});
export type TeamCreateWorkflowInput = typeof TeamCreateWorkflowInput.Type;

export const TeamApprovePlanInput = Schema.Struct({
  threadId: ThreadId,
  workItems: Schema.Array(TeamWorkItem),
});
export type TeamApprovePlanInput = typeof TeamApprovePlanInput.Type;

/** A direct, run-scoped follow-up. It never becomes a parent-thread turn. */
export const TeamMessageRunInput = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
  message: TrimmedNonEmptyString,
});
export type TeamMessageRunInput = typeof TeamMessageRunInput.Type;

export const TeamWorkflowControlInput = Schema.Struct({ threadId: ThreadId });
export type TeamWorkflowControlInput = typeof TeamWorkflowControlInput.Type;

export const TeamInterruptRunInput = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
});
export type TeamInterruptRunInput = typeof TeamInterruptRunInput.Type;

export const TeamRespondRunApprovalInput = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
  requestId: TrimmedNonEmptyString,
  decision: Schema.Literals(["accept", "acceptForSession", "decline", "cancel"]),
});
export type TeamRespondRunApprovalInput = typeof TeamRespondRunApprovalInput.Type;

export const TeamRespondRunUserInputInput = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
  requestId: TrimmedNonEmptyString,
  answers: Schema.Record(Schema.String, Schema.Unknown),
});
export type TeamRespondRunUserInputInput = typeof TeamRespondRunUserInputInput.Type;

export const TeamRetryWorkItemInput = Schema.Struct({
  threadId: ThreadId,
  workItemId: WorkItemId,
});
export type TeamRetryWorkItemInput = typeof TeamRetryWorkItemInput.Type;
