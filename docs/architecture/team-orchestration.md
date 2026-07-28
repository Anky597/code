# Team orchestration with same-thread provider handoff

Status: implemented first release  
Audience: engineers implementing Pathfinder provider orchestration, contracts, projections, and UI  
Primary goal: add a cost-aware lead/executor/reviewer workflow without removing or weakening the existing same-thread provider-switch context handoff

Implementation note (2026-07-28): the first-release vertical slice and all six
milestones below are wired end to end. The file remains the architectural
contract for future extensions; items explicitly labelled “future” or listed as
non-goals are intentionally outside the first release.

## 1. Product outcome

Pathfinder should support both of these workflows inside one user-visible thread:

1. **Manual provider switching**
   - The user starts with Claude Opus, switches to Codex, Claude, OpenCode, or another configured provider instance, and continues in the same Pathfinder thread.
   - Each provider still owns a separate native session.
   - Pathfinder transfers a bounded text representation of the prior conversation when the target provider cannot resume the source provider's native session.
   - The existing `provider.context-handoff` activity remains visible in the timeline.

2. **Team orchestration**
   - A strong model acts as lead and reviewer.
   - A cheaper execution model implements bounded work items.
   - The lead reviews the actual workspace diff and verification results.
   - Failed reviews create structured repair work and return it to the executor.
   - The cycle continues until accepted, paused, cancelled, or escalated to the user.
   - The user can open and message any child run directly without leaving the parent thread.

The team workflow is additive. It must use the same provider/session infrastructure as manual switching, not introduce an unrelated agent runtime.

## 2. Non-goals for the first release

- Sharing provider-native session identifiers between different drivers.
- Copying pending approval callbacks or provider-specific slash-command state across drivers.
- Blindly replaying the complete parent transcript into every executor or reviewer.
- Allowing agents to merge, push, publish, deploy, or discard user changes merely because team mode is enabled.
- Running an unbounded autonomous repair loop.
- Parallel multi-writer edits to the same workspace in the first release.
- Replacing provider-native subagents. Pathfinder orchestration sits above provider-native capabilities.

## 3. Existing behavior that must be preserved

The implementation must preserve these existing paths:

- `ProviderCommandReactor` selects or restarts provider sessions for a logical thread.
- Cross-driver switches start a target-native session instead of attempting an invalid native resume.
- `buildProviderSwitchContextHandoff` produces the bounded cross-provider prompt.
- `appendProviderContextHandoffActivity` records the handoff in the thread timeline.
- Provider runtime events continue through `ProviderRuntimeIngestion`.
- Provider sessions continue to be tracked through `ProviderSessionDirectory`.
- Proposed plans remain first-class projected entities.
- Manual model/provider selection continues to work with team mode disabled.
- Existing approvals and structured user-input requests remain scoped to the native provider session that created them.

The implementation should refactor common handoff logic only when tests demonstrate identical manual-switch behavior.

## 4. Core invariants

1. A Pathfinder thread is the durable user-facing conversation.
2. A provider session is a driver-native execution context.
3. A task run is one role-bound unit of work performed by one provider session.
4. Cross-provider continuation uses a Pathfinder-generated handoff; it never pretends that native session continuity exists.
5. The task ledger is the source of truth for workflow status.
6. Git/workspace state is the source of truth for code changes.
7. An executor's textual completion claim is never sufficient for acceptance.
8. Only one run may hold the workspace write lease in the first release.
9. Reviewers default to read-only tool policy.
10. Destructive or externally visible operations retain their existing approval requirements.
11. Automatic repair attempts are bounded.
12. Every automatic transition is persisted and replayable.
13. Existing manual turns are valid even when no team workflow exists.

## 5. Conceptual model

```text
Pathfinder thread
├── canonical messages and activities
├── active manual provider binding
├── provider handoff history
└── optional team workflow
    ├── lead run (Claude Opus)
    ├── work item 1
    │   ├── executor run (Codex / cheaper model)
    │   ├── verification attempt
    │   ├── reviewer run (Claude Opus)
    │   └── repair runs
    ├── work item 2
    └── final lead acceptance
```

The parent thread renders a concise summary. Child-run transcripts remain accessible as drill-down surfaces.

## 6. Terminology

- **Team workflow**: one orchestrated execution of an approved plan.
- **Lead**: creates/decomposes the plan, resolves scope ambiguity, and gives final acceptance.
- **Executor**: edits the workspace and runs bounded verification.
- **Reviewer**: evaluates acceptance criteria against real artifacts.
- **Work item**: a bounded implementation unit with explicit acceptance criteria.
- **Run**: one provider session acting in one role for one work item or workflow stage.
- **Artifact**: structured durable input or output attached to a workflow, work item, or run.
- **Handoff**: bounded conversation context transferred across provider sessions.
- **Repair loop**: reviewer feedback followed by another executor attempt.
- **Workspace lease**: exclusive permission for one run to mutate a workspace.

## 7. Persistence model

Prefer event-sourced orchestration commands plus projection tables, consistent with the current architecture.

### 7.1 Team workflow

```ts
interface TeamWorkflow {
  id: TeamWorkflowId;
  threadId: ThreadId;
  title: string;
  status:
    | "draft"
    | "planning"
    | "awaiting-user-approval"
    | "running"
    | "awaiting-final-review"
    | "completed"
    | "paused"
    | "cancelled"
    | "failed";
  leadProfileId: AgentProfileId;
  executorProfileId: AgentProfileId;
  reviewerProfileId: AgentProfileId;
  maxRepairAttempts: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  completedAt: IsoDateTime | null;
}
```

### 7.2 Work item

```ts
interface TeamWorkItem {
  id: TeamWorkItemId;
  workflowId: TeamWorkflowId;
  parentWorkItemId: TeamWorkItemId | null;
  ordinal: number;
  title: string;
  brief: string;
  acceptanceCriteria: readonly AcceptanceCriterion[];
  allowedPaths: readonly string[];
  dependencyIds: readonly TeamWorkItemId[];
  status:
    | "draft"
    | "ready"
    | "blocked"
    | "implementing"
    | "awaiting-verification"
    | "awaiting-review"
    | "changes-requested"
    | "approved"
    | "cancelled"
    | "failed";
  activeRunId: TeamRunId | null;
  repairAttempt: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}
```

Acceptance criteria should be independently addressable:

```ts
interface AcceptanceCriterion {
  id: string;
  text: string;
  required: boolean;
}
```

### 7.3 Agent profile

Profiles describe a role and provider selection. They are configuration, not live sessions.

```ts
interface AgentProfile {
  id: AgentProfileId;
  name: string;
  role: "lead" | "executor" | "reviewer";
  modelSelection: ModelSelection;
  runtimeMode: RuntimeMode;
  interactionMode: ProviderInteractionMode;
  toolPolicy: "read-only" | "workspace-write" | "inherit-thread";
  instructions: string;
}
```

Defaults:

- Lead: plan interaction mode, read-only until the user approves.
- Executor: workspace-write with the thread's existing approval policy.
- Reviewer: read-only.

### 7.4 Run

```ts
interface TeamRun {
  id: TeamRunId;
  workflowId: TeamWorkflowId;
  workItemId: TeamWorkItemId | null;
  threadId: ThreadId;
  role: "lead" | "executor" | "reviewer";
  profileId: AgentProfileId;
  providerInstanceId: ProviderInstanceId;
  modelSelection: ModelSelection;
  providerSessionThreadId: string | null;
  status:
    | "queued"
    | "starting"
    | "running"
    | "awaiting-provider-input"
    | "completed"
    | "failed"
    | "interrupted"
    | "cancelled";
  inputArtifactIds: readonly TeamArtifactId[];
  outputArtifactIds: readonly TeamArtifactId[];
  startedAt: IsoDateTime | null;
  completedAt: IsoDateTime | null;
  failure: TeamRunFailure | null;
}
```

Do not overload the parent thread's single provider runtime binding to represent all child runs. Add a run-scoped provider binding keyed by `TeamRunId`, while keeping the existing thread binding for manual conversation turns.

### 7.5 Artifacts

```ts
type TeamArtifactKind =
  | "user-goal"
  | "conversation-handoff"
  | "plan"
  | "work-item-brief"
  | "acceptance-criteria"
  | "implementation-report"
  | "verification-report"
  | "review-report"
  | "repair-instructions"
  | "workspace-baseline"
  | "workspace-diff"
  | "decision"
  | "usage-report";

interface TeamArtifact {
  id: TeamArtifactId;
  workflowId: TeamWorkflowId;
  workItemId: TeamWorkItemId | null;
  runId: TeamRunId | null;
  kind: TeamArtifactKind;
  version: number;
  mediaType: "application/json" | "text/markdown";
  payload: unknown;
  createdAt: IsoDateTime;
}
```

Large patches should use the existing diff/checkpoint blob infrastructure rather than being duplicated as JSON.

## 8. Conversation handoff composition

Team orchestration must use the existing provider-switch handoff and add structured task context.

### 8.1 Manual switch prompt

The existing shape remains:

```text
[Pathfinder provider handoff]
Prior relevant messages...

[Current user request]
...
```

### 8.2 Executor prompt

```text
[Pathfinder conversation handoff]
Bounded relevant parent-thread context.

[Role]
You are the executor for Work Item WI-003.

[Approved work item]
Title
Brief
Acceptance criteria
Allowed paths
Dependencies already completed

[Workspace baseline]
Repository root
Git base/checkpoint
Pre-existing dirty paths

[Previous reviewer feedback]
Included only for repair runs.

[Required completion report]
- changed files
- verification commands and results
- acceptance criterion evidence
- unresolved risks
```

### 8.3 Reviewer prompt

```text
[Pathfinder conversation handoff]
Only the parent-thread messages relevant to requirements and decisions.

[Role]
You are the read-only reviewer for Work Item WI-003.

[Acceptance criteria]
...

[Executor report]
...

[Actual workspace evidence]
Baseline checkpoint
Current diff
Changed-file list
Verification report

[Required response schema]
Decision: approved | changes-requested | blocked
Criterion results
Findings with severity and file references
Repair instructions
```

### 8.4 Lead final-review prompt

The lead receives:

- Original user goal.
- Approved plan.
- Per-work-item decisions.
- Final cumulative diff summary.
- Verification summary.
- Outstanding warnings.

The lead should not receive every child transcript unless it explicitly requests one.

### 8.5 Token budgets

Maintain independent caps:

- Conversation handoff message count and character count.
- Work-item brief size.
- Diff/patch size.
- Test-output size.
- Reviewer report size.
- Maximum accumulated repair history.

When an artifact exceeds its cap, preserve:

1. Acceptance criteria.
2. Changed file paths.
3. Failure messages.
4. First and last relevant output segments.
5. A truncation marker and original byte count.

## 9. Workflow state machine

### 9.1 Workflow states

```text
draft
  → planning
  → awaiting-user-approval
  → running
  → awaiting-final-review
  → completed

awaiting-user-approval → cancelled
running → paused | failed | cancelled
paused → running | cancelled
awaiting-final-review → running | completed | failed
```

### 9.2 Work-item states

```text
draft
  → ready
  → implementing
  → awaiting-verification
  → awaiting-review
  → approved

awaiting-review
  → changes-requested
  → implementing

ready → blocked
blocked → ready
any non-terminal state → cancelled | failed
```

### 9.3 Guard conditions

- A work item becomes `ready` only when all dependencies are `approved`.
- Only an approved plan can create executable work items.
- Only one executor run can hold the same workspace write lease.
- Review starts only after the executor run settles and automated verification is recorded.
- `approved` requires all required acceptance criteria to pass.
- `completed` requires all required work items to be approved and final lead review to pass.
- `repairAttempt >= maxRepairAttempts` escalates to the user instead of spawning another run.

## 10. Orchestration commands and events

Add schemas to `packages/contracts/src/orchestration.ts` or a focused
`packages/contracts/src/teamOrchestration.ts` imported by the orchestration contract.

### 10.1 Commands

```text
team.workflow.create
team.workflow.request-plan
team.workflow.approve-plan
team.workflow.reject-plan
team.workflow.pause
team.workflow.resume
team.workflow.cancel
team.work-item.delegate
team.work-item.request-review
team.work-item.request-repair
team.work-item.cancel
team.run.interrupt
team.run.user-message
team.run.respond-to-approval
team.run.respond-to-user-input
```

All mutating commands require:

- `commandId`
- expected aggregate version or idempotency key
- actor/source metadata
- `createdAt`

### 10.2 Domain events

```text
team.workflow.created
team.workflow.plan-requested
team.workflow.plan-proposed
team.workflow.plan-approved
team.workflow.status-changed
team.work-item.created
team.work-item.status-changed
team.run.queued
team.run.started
team.run.provider-bound
team.run.completed
team.run.failed
team.review.completed
team.artifact.created
team.workspace-lease.acquired
team.workspace-lease.released
```

Activities in the parent thread should be derived from these events, not separately written by UI code.

## 11. Server services

### 11.1 TeamWorkflowService

Responsibilities:

- Validate workflow commands.
- Enforce state-machine transitions.
- Create work items from an approved structured plan.
- Select the next ready work item.
- Decide whether to request review, repair, final review, or user escalation.
- Remain provider-agnostic.

Suggested files:

```text
apps/server/src/team/Services/TeamWorkflowService.ts
apps/server/src/team/Layers/TeamWorkflowService.ts
apps/server/src/team/Errors.ts
```

### 11.2 TeamRunReactor

Responsibilities:

- React to queued runs.
- Resolve the agent profile and provider instance.
- Build run prompts from artifacts plus the existing conversation handoff builder.
- Start/resume the run-scoped provider session.
- Route runtime events into the correct run.
- Persist provider binding metadata.
- Settle runs on completion, failure, or interruption.

Do not add team branching directly into every path in `ProviderCommandReactor`.
Extract a reusable provider-turn dispatch helper where manual turns and team runs genuinely share behavior.

### 11.3 TeamArtifactService

Responsibilities:

- Store and version small artifacts.
- Reference checkpoint/diff blobs for large content.
- Redact secrets using existing diagnostic-safe patterns.
- Produce bounded prompt renderings.
- Preserve raw structured artifacts for UI and auditing.

### 11.4 WorkspaceLeaseService

Initial implementation:

- Key by normalized workspace root.
- One writer at a time.
- Multiple read-only reviewers allowed.
- Lease acquisition/release persisted or recoverable after restart.
- Expired leases reconciled against active provider sessions.

Future worktree-parallel execution can be added without changing the workflow schema.

### 11.5 VerificationService

Responsibilities:

- Execute only commands approved in the plan or selected from project scripts.
- Capture exit status, duration, bounded stdout/stderr, and affected scope.
- Produce a `verification-report` artifact.
- Never interpret a passing command as complete product acceptance.

## 12. Provider adapter requirements

Extend provider capability discovery with orchestration-relevant fields:

```ts
interface TeamProviderCapabilities {
  supportsPlanInteraction: boolean;
  supportsStructuredOutput: boolean;
  supportsSessionResume: boolean;
  supportsRunMessaging: boolean;
  supportsRunInterruption: boolean;
  supportsToolRestriction: boolean;
  supportsReadOnlyReview: boolean;
  supportsUsageReporting: boolean;
}
```

Provider-specific behavior stays behind adapters:

- Claude may use plan mode and provider-native subagents internally.
- Codex may use its native review or subagent facilities internally.
- OpenCode or future drivers may offer only basic session/turn behavior.
- Pathfinder still treats the provider run as one executor/reviewer boundary.

If a provider lacks structured output, parse a strict Markdown template and mark the artifact as `unvalidated` until server validation succeeds.

## 13. Workspace safety and Git strategy

### 13.1 First release

- Sequential execution in the thread's current workspace/worktree.
- Capture a baseline checkpoint before each executor run.
- Record pre-existing dirty paths separately.
- Review only the delta attributable to the work item when possible.
- Never automatically revert unrelated changes.

### 13.2 Repair runs

- Resume the same executor-native session when compatible.
- Otherwise create a new session with conversation handoff, work-item artifacts, and prior review feedback.
- Preserve the same workspace and baseline lineage.

### 13.3 Future parallel mode

- One worktree per independent work item.
- Explicit integration work item merges selected changes.
- Conflicts become user-visible blockers.
- Do not include parallel writing in the first migration.

## 14. Permissions and approvals

- Team mode must not broaden the parent thread's authority.
- Lead and reviewer profiles default to read-only.
- Executor runtime mode is explicit and visible.
- Provider-native approvals are routed to the child run card and parent activity feed.
- A pending approval blocks only its run, not the entire UI.
- External operations such as push, PR creation, deployment, publishing, or messaging keep existing approval behavior.
- Child runs cannot answer user questions on behalf of the user.
- User input requests show the requesting role and provider.

## 15. UI information architecture

### 15.1 Thread header

Add a compact team-mode control near provider/model selection:

```text
[Team: Plan → Build → Review]
```

Popover fields:

- Mode: single agent / team.
- Lead profile.
- Executor profile.
- Reviewer profile.
- Maximum repair attempts.
- Require plan approval.
- Require final review.

The current provider selector remains available for manual turns.

### 15.2 Parent timeline

Render concise cards:

```text
Plan ready · Claude Opus
4 work items · awaiting approval
[Review plan] [Approve]
```

```text
Implementing · Codex
Explorer status decorations
3 files changed · tests running
[Open run]
```

```text
Review · Claude Opus
Changes requested · 2 findings
[View findings] [Open diff]
```

Do not stream every child token into the parent timeline. Show meaningful lifecycle updates and the final child message.

### 15.3 Tasks right-panel surface

Add `team` to the existing right-panel surface model.

```text
Team
├── Plan                         Approved
├── 1. Contracts                Approved
├── 2. Server orchestration     Reviewing
│   ├── Executor · Codex        Complete
│   └── Reviewer · Opus         Running
└── 3. UI                       Blocked by 2
```

Each work item exposes:

- Status.
- Assigned profile/model.
- Repair attempt.
- Acceptance criteria.
- Changed files.
- Verification results.
- Review findings.
- Open child transcript.
- Pause/cancel/retry actions when valid.

### 15.4 Child-run transcript

Open as a right-panel tab or nested route:

- Clearly label role, provider instance, and model.
- Render provider-native tool events, approvals, and user-input questions.
- Allow direct user messages.
- A direct user message becomes a `team.run.user-message` command and a decision artifact.
- Provide "Return to parent" and "View parent task."

Direct chat must not silently change the work item's acceptance criteria. A scope-changing user message should require lead reconciliation.

### 15.5 Handoff visibility

Preserve the existing parent timeline handoff activity and add run-level details:

```text
Context shared with Codex
18 messages · 11,420 characters
Task artifacts: plan, acceptance criteria, baseline
```

Never claim attachments, approvals, or native provider state were transferred when they were not.

### 15.6 Cost and usage

When supported:

- Show tokens/cost per run.
- Aggregate by role and workflow.
- Distinguish reported provider usage from estimates.
- Provide a budget warning, not an automatic cancellation, in the first release.

## 16. Client state and transport

Add subscription/query families in `packages/client-runtime`:

```text
teamEnvironment.workflow(threadId)
teamEnvironment.run(runId)
teamEnvironment.createWorkflow
teamEnvironment.approvePlan
teamEnvironment.pauseWorkflow
teamEnvironment.resumeWorkflow
teamEnvironment.cancelWorkflow
teamEnvironment.messageRun
teamEnvironment.respondToRunApproval
```

Prefer streamed projection snapshots:

- Workflow shell for timeline/sidebar.
- Workflow detail for the Tasks panel.
- Run detail/transcript only while opened.

Do not load every child transcript with the parent thread.

## 17. Projection model

Suggested projection tables:

```text
projection_team_workflows
projection_team_work_items
projection_team_runs
projection_team_artifacts
projection_team_review_findings
projection_team_workspace_leases
```

Add indexes for:

- workflow by thread and updated time
- work item by workflow and ordinal
- active runs by status
- artifacts by work item/run and version
- leases by normalized workspace root

Projection rebuild from domain events must produce the same UI state.

## 18. Failure and recovery behavior

### Provider start failure

- Mark the run failed.
- Release the workspace lease.
- Keep the work item retryable.
- Do not stop or replace a healthy manual thread session.

### Provider rate limit or overload

- Persist partial output if available.
- Mark the run interrupted/failed with a retryable failure kind.
- Offer retry with the same profile or reassign provider.

### Server restart

- Reconcile projected running runs with `ProviderSessionDirectory`.
- Resume compatible live sessions.
- Mark orphaned runs interrupted.
- Release orphaned workspace leases.

### Review parsing failure

- Preserve the raw reviewer response.
- Retry structured extraction once without rerunning the review.
- Escalate to the user if validation still fails.

### Dirty workspace outside allowed paths

- Do not automatically revert.
- Record a scope violation finding.
- Block approval until lead/user disposition.

### User manually switches provider during a team run

- Manual parent turns remain allowed.
- The running child keeps its own provider binding.
- New parent decisions become artifacts only when explicitly applied to the workflow.

### User edits files during executor work

- Detect overlapping paths using checkpoints/diffs.
- Mark the work item `blocked` for conflict review.
- Preserve both sets of changes.

## 19. Migration and compatibility

1. Add nullable/new projection tables without changing existing thread rows.
2. Team mode defaults off.
3. Existing threads decode with no workflow.
4. Existing provider context-handoff activities remain valid.
5. Existing proposed plans can be converted into a draft workflow only after user action.
6. Do not auto-create workflows for historical plans.
7. Use schema transforms/defaults for rollout compatibility, following existing contract patterns.
8. Keep desktop/web/mobile clients tolerant of unknown team activities during staggered upgrades.

## 20. Observability

Add spans and structured logs:

```text
TeamWorkflow.create
TeamWorkflow.transition
TeamRun.queue
TeamRun.start
TeamRun.dispatchProviderTurn
TeamRun.complete
TeamReview.evaluate
WorkspaceLease.acquire
WorkspaceLease.release
TeamArtifact.renderPrompt
```

Safe attributes:

- workflow/run/work-item identifiers
- role
- provider driver and instance id
- state transition
- artifact kinds and sizes
- handoff message/character counts
- repair attempt
- duration and usage totals

Do not log prompt bodies, secrets, attachment contents, or raw approval payloads.

## 21. Test strategy

### Contracts

- Encode/decode every command, event, projection, and error.
- Historical payloads without team fields.
- Invalid transitions and malformed reviewer reports.
- Bounded artifact sizes.

### Workflow service

- Happy path: plan → approve → execute → review → complete.
- Rejected plan.
- Dependency ordering.
- Repair accepted on second attempt.
- Repair-limit escalation.
- Pause/resume/cancel.
- Idempotent duplicate commands.

### Provider integration

- Manual cross-provider handoff remains unchanged.
- Executor run receives both conversation handoff and task artifacts.
- Reviewer receives actual diff and verification artifacts.
- Same-provider repair resumes when supported.
- Cross-provider repair starts fresh with a handoff.
- Run binding does not overwrite manual thread binding.
- Run approval routes to the correct provider session.

### Workspace safety

- Single-writer lease.
- Read-only reviewer while executor is settled.
- Lease release on success, failure, interruption, and restart reconciliation.
- Pre-existing dirty files are not attributed to the executor.
- Overlapping user edits produce a blocker.

### UI

- Team mode off preserves current thread UX.
- Plan card approval.
- Work-item lifecycle rendering.
- Child-run transcript drill-down.
- Provider/model/role labels.
- Approval and question routing.
- Repair findings and retry.
- Context-handoff activity details.
- Responsive right-panel behavior.
- Accessibility: focus order, labels, status announcements, reduced motion.

### End-to-end

Minimum release scenario:

1. Create a thread on Claude Opus.
2. Enable team mode and request a plan.
3. Approve a two-item plan.
4. Execute item one on Codex.
5. Review on Claude Opus and request changes.
6. Repair on the same Codex session.
7. Approve item one.
8. Execute and approve item two.
9. Complete final lead review.
10. Manually switch the parent thread provider and confirm existing context handoff still works.

## 22. Implementation milestones

### Milestone 0: contract and architecture lock

- Finalize identifiers, schemas, state machines, and safety invariants.
- Add contract tests.
- No UI or provider execution.

Exit criteria: schemas round-trip and invalid transitions are documented.

### Milestone 1: durable workflow ledger

- Add migrations, repositories, events, commands, and projections.
- Implement workflow/work-item state transitions.
- Add snapshot queries.

Exit criteria: workflows rebuild correctly from events.

### Milestone 2: run-scoped provider sessions

- Add run-scoped bindings.
- Build team prompt composer using the existing context-handoff logic.
- Route runtime events, approvals, interruption, and completion.
- Protect the existing manual session binding.

Exit criteria: a test executor run completes without changing manual switching behavior.

### Milestone 3: workspace evidence and review gate

- Add baseline checkpoints, write lease, verification artifacts, and diff evidence.
- Add structured reviewer output and repair loop.
- Enforce attempt limits and scope violations.

Exit criteria: executor → reviewer → repair → approval passes integration tests.

### Milestone 4: parent timeline and Tasks panel

- Add team-mode configuration.
- Add plan/work/review cards.
- Add Tasks right-panel surface.
- Add child-run transcript and direct messaging.

Exit criteria: complete workflow can be operated without server CLI access.

### Milestone 5: usage controls and hardening

- Usage reporting.
- Budget warnings.
- restart recovery.
- compatibility testing across configured providers.
- mobile read/operate parity where appropriate.

Exit criteria: release checklist and end-to-end suite pass.

## 23. File-by-file starting map

Contracts:

```text
packages/contracts/src/teamOrchestration.ts              new
packages/contracts/src/orchestration.ts                  commands/events integration
packages/contracts/src/rpc.ts                            RPC methods
packages/contracts/src/ipc.ts                            NativeApi methods
packages/contracts/src/providerInstance.ts               capability linkage if needed
```

Persistence and migrations:

```text
apps/server/src/persistence/Migrations/                  new migration
apps/server/src/persistence/Repositories/                workflow/run/artifact repositories
apps/server/src/orchestration/projector.ts               team projections
```

Server orchestration:

```text
apps/server/src/team/Services/TeamWorkflowService.ts     new
apps/server/src/team/Layers/TeamWorkflowService.ts       new
apps/server/src/team/Services/TeamArtifactService.ts     new
apps/server/src/team/Layers/TeamRunReactor.ts            new
apps/server/src/team/Layers/WorkspaceLeaseService.ts     new
apps/server/src/team/Layers/VerificationService.ts       new
apps/server/src/orchestration/Layers/ProviderCommandReactor.ts
apps/server/src/provider/Services/ProviderSessionDirectory.ts
apps/server/src/provider/Layers/ProviderService.ts
apps/server/src/server.ts                                layer wiring
apps/server/src/ws.ts                                    RPC routing
```

Client runtime:

```text
packages/client-runtime/src/state/team.ts                new
apps/web/src/state/team.ts                               new
```

Web UI:

```text
apps/web/src/components/team/TeamModeControl.tsx         new
apps/web/src/components/team/TeamTimelineCard.tsx        new
apps/web/src/components/team/TeamTasksPanel.tsx          new
apps/web/src/components/team/TeamRunTranscript.tsx       new
apps/web/src/components/team/TeamReviewFindings.tsx      new
apps/web/src/components/ChatView.tsx                     surface integration
apps/web/src/rightPanelStore.ts                          team/run surfaces
apps/web/src/session-logic.ts                            timeline projection
```

Tests should sit next to each changed module and follow the focused-test rules in `AGENTS.md`.

## 24. Recommended first vertical slice

Implement one sequential, user-approved flow:

```text
Claude lead proposes structured plan
→ user approves
→ one Codex executor run edits current workspace
→ focused verification runs
→ Claude reviewer reads actual diff
→ reviewer approves or requests one repair
→ parent timeline shows the complete lifecycle
```

The slice must also include a regression test proving that a normal manual
Claude → Codex switch in the same parent thread still creates the existing
bounded context handoff and activity.

## 25. Definition of done

The feature is complete only when:

- Manual same-thread provider switching and context transfer still work.
- Team workflows are durable across server restarts.
- Lead, executor, and reviewer may use different configured provider instances.
- Child runs have independent provider bindings and inspectable transcripts.
- The executor receives bounded conversation context plus structured task artifacts.
- The reviewer evaluates the actual workspace diff and verification report.
- Repair loops are bounded and visible.
- Workspace ownership prevents concurrent accidental writes.
- User approvals/questions route to the correct run.
- The parent timeline remains concise.
- The Tasks panel exposes complete workflow state.
- Existing single-agent threads require no migration action.
- Focused contract, server, web, and end-to-end tests pass.

## 26. Implemented first-release map

The implementation is intentionally grouped into focused contracts, persistence,
runtime, and UI modules rather than mirroring every suggested filename above.

- Contracts and transport: `packages/contracts/src/team.ts`,
  `packages/contracts/src/rpc.ts`, and `apps/web/src/state/team.ts`.
- Durable ledger: migrations `035_TeamOrchestration`,
  `036_TeamVerificationCommands`, and `037_TeamOrchestrationEvents`, backed by
  `ProjectionTeamWorkflowRepository`.
- Workflow state machine: `TeamWorkflowService` owns plan approval, dependency
  readiness, status transitions, retry, repair limits, and snapshots.
- Run-scoped sessions: `TeamRunCoordinator` owns independent lead, executor,
  reviewer, and repair provider sessions without rebinding the parent manual
  thread.
- Context continuity: executor runs reuse
  `buildProviderSwitchContextHandoff`; manual provider switching keeps its
  existing bounded handoff and timeline activity.
- Workspace safety: executor runs acquire the persisted single-writer lease,
  capture a baseline, and always release the lease after settlement or startup
  reconciliation.
- Evidence gate: the server executes only plan-approved verification commands,
  captures bounded stdout/stderr and duration, records changed paths and scope
  violations, and prevents reviewer approval when verification failed.
- Recovery: startup reconciliation marks orphaned projected runs interrupted,
  releases their leases, and leaves their work items visibly retryable.
- Provider interaction: approvals, structured questions, direct messages, and
  interruption are routed by both parent thread id and child run id.
- UI: the Team right-panel surface supports role/provider/model configuration,
  editable plan approval, repair limits, workflow controls, retry, run
  drill-down, direct messaging, approvals/questions, artifacts, usage totals,
  and live refresh. A compact parent timeline card exposes current progress
  without streaming child transcripts into the main conversation.
- Compatibility: team mode is opt-in, existing threads need no migration action,
  and provider capability flags are optional so existing adapters retain their
  behavior.

Validation for this implementation covers contract decoding, migration
upgrades/event persistence, workflow and parsing logic, provider session
directory behavior, manual provider-switch regressions, and web chat logic.
