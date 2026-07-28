# Chat-first team orchestration: Terra implementation plan

Status: ready for implementation
Intended implementer: Terra
Supersedes the side-panel-first UX described by the first implementation of
`team-orchestration.md`

## 1. Objective

Pathfinder must provide one primary user conversation backed by an orchestrator
that can delegate work to independent provider-native sessions.

The user talks to the parent Pathfinder thread. The parent orchestrator may
start Claude, Codex, Cursor, OpenCode, Grok, or any configured provider instance
as a child run. Child runs remain inspectable and directly addressable. Their
important progress and results return to the parent conversation.

The Team panel is an operational control plane. It is not the primary place to
enter the goal, receive the plan, or understand the final result.

```text
Parent Pathfinder thread
├── normal user/orchestrator conversation
├── inline plan, progress, review, and completion activities
└── child threads
    ├── lead / planner provider session
    ├── executor provider session(s)
    └── reviewer provider session(s)
```

## 2. Current implementation assessment

### Keep and reuse

- Team contracts in `packages/contracts/src/team.ts`.
- Team RPC registration in `packages/contracts/src/rpc.ts`.
- Migrations 035–037 and projection tables.
- `ProjectionTeamWorkflowRepository`.
- Workflow/work-item state-machine primitives.
- Provider/model profiles for lead, executor, and reviewer.
- Run-scoped provider sessions.
- Existing bounded provider-switch context handoff.
- Workspace baseline, diff evidence, verification commands, repair limits, and
  workspace leases.
- Approval, structured-question, interruption, retry, pause, resume, cancel, and
  direct-message provider operations.
- Manual same-thread provider switching.

### Replace or substantially refactor

- Creating a workflow by typing the goal into `TeamPanel`.
- Treating `TeamRun` as sufficient child-thread UX state.
- The single shallow `TeamTimelineCard` above the message list.
- Using an initial `plan` artifact containing the raw goal as if it were a
  proposed plan.
- Waiting for strict JSON parsing without a user-visible planning failure state.
- Showing raw artifacts as the child transcript.
- Hiding lead/executor/reviewer output from the parent conversation.

## 3. Non-negotiable product invariants

1. The main composer remains the primary input.
2. Team mode is selected before sending a normal parent-thread message.
3. The initial user message is persisted as a normal canonical user message.
4. The orchestrator response and proposed plan appear in the main timeline.
5. Every child has an independent provider-native session and durable transcript.
6. Child bindings never overwrite the parent thread's manual provider binding.
7. Important child lifecycle events are projected into the parent timeline.
8. Child token deltas do not flood the parent timeline.
9. The user can open a child transcript and send a message directly to it.
10. Direct child messages do not silently change approved task scope.
11. Provider approvals and questions are visibly associated with the child that
    created them.
12. A planning/provider/parsing failure must produce an actionable parent card;
    it must never remain silently at `planning · 0/0`.
13. Team mode never broadens filesystem or external-action permissions.
14. Team mode off preserves the current single-agent experience.

## 4. Target user journey

### 4.1 Start

1. User opens or creates a Pathfinder thread.
2. User selects `Single agent` or `Team` beside the normal composer.
3. In Team mode, a compact configuration popover selects:
   - Lead provider instance and model.
   - Executor provider instance and model.
   - Reviewer provider instance and model.
   - Maximum repair attempts.
4. User writes the goal in the normal composer and sends it.
5. The message appears normally in the parent timeline.

### 4.2 Plan

1. Server creates the workflow from the canonical parent message.
2. Lead child session receives bounded parent context and the user goal.
3. Parent timeline shows `Lead is planning`.
4. Lead output is durably captured.
5. Valid structured work items produce an inline proposed-plan card.
6. User may edit, approve, reject, or ask the lead to revise the plan from the
   parent timeline.
7. Parse/provider failures show retry, open-child, and cancel actions.

### 4.3 Execute and review

1. Approving the plan launches the next dependency-ready executor.
2. Parent timeline shows a compact executor progress card.
3. Detailed tool events and text remain in the child transcript.
4. Verification results and changed-file summary update the parent card.
5. Reviewer receives the real diff and verification artifacts.
6. Reviewer approval or change request appears in the parent timeline.
7. Repair runs remain bounded and visible.

### 4.4 Direct child conversation

1. User clicks `Open child` on a parent activity or Team panel row.
2. Right panel opens a first-class child transcript surface.
3. It shows role, provider, model, status, messages, tool events, approvals,
   questions, usage, and task relationship.
4. User sends a direct message using a dedicated child composer.
5. The message is persisted as a child transcript message and sent to the same
   provider-native session.
6. Scope-changing messages are labelled and require parent/lead reconciliation
   before acceptance criteria change.

### 4.5 Complete

1. Final lead review evaluates cumulative evidence.
2. Parent timeline receives a final orchestrator response summarizing completed
   work, verification, changed files, warnings, and remaining decisions.
3. Team panel remains available as the audit/control view.

## 5. Contract changes

Implement in `packages/contracts/src/team.ts` and `packages/contracts/src/rpc.ts`.

### 5.1 Execution mode

Add a client-only or contract-backed composer selection:

```ts
type ThreadExecutionMode = "single-agent" | "team";
```

Do not persist Team mode as the permanent behavior of every future turn. Persist
the execution mode on the submitted parent turn or team-start command.

### 5.2 Parent activity projection

Add a structured team parent activity:

```ts
type TeamParentActivity =
  | { type: "team.workflow.started"; workflowId; goalMessageId }
  | { type: "team.plan.pending"; workflowId; runId }
  | { type: "team.plan.proposed"; workflowId; artifactId }
  | { type: "team.plan.failed"; workflowId; runId; message; retryable }
  | { type: "team.work.started"; workflowId; workItemId; runId }
  | { type: "team.work.progress"; workflowId; workItemId; runId; summary }
  | { type: "team.verification.completed"; workflowId; workItemId; passed }
  | { type: "team.review.completed"; workflowId; workItemId; decision }
  | { type: "team.workflow.completed"; workflowId; summaryArtifactId }
  | { type: "team.workflow.blocked"; workflowId; message };
```

Prefer integration with the existing canonical activity projection rather than
inventing a second timeline query.

### 5.3 Child transcript

Add durable child transcript entries:

```ts
interface TeamRunTranscriptEntry {
  id: string;
  workflowId: TeamWorkflowId;
  runId: TeamRunId;
  sequence: number;
  kind:
    | "user-message"
    | "assistant-message"
    | "reasoning"
    | "tool"
    | "approval"
    | "question"
    | "status"
    | "error";
  payload: unknown;
  createdAt: IsoDateTime;
}
```

Add:

- `team.getRunDetail`
- `team.messageRun`
- Existing approval/question response commands extended to return the refreshed
  run detail or trigger its query invalidation.

Run detail must be independently queryable. Do not load every child transcript
with the parent thread.

### 5.4 Start-from-parent command

Replace the side-panel-oriented creation payload with a command connected to the
canonical user message:

```ts
interface TeamStartFromParentTurnInput {
  threadId: ThreadId;
  userMessageId: MessageId;
  goal: string;
  profiles: {
    lead: TeamAgentProfile;
    executor: TeamAgentProfile;
    reviewer: TeamAgentProfile;
  };
  maxRepairAttempts: number;
  commandId: string;
}
```

The normal user turn must remain visible even if team startup fails.

## 6. Persistence changes

Create a new additive migration. Do not rewrite migrations 035–037.

### 6.1 Run transcript table

```sql
projection_team_run_transcript_entries (
  entry_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(run_id, sequence)
)
```

Indexes:

- `(run_id, sequence)`
- `(workflow_id, created_at)`

### 6.2 Parent activity linkage

Either:

- emit existing orchestration activities referencing workflow/run/artifact ids,
  or
- add a projection table only if existing activity schemas cannot represent team
  activities cleanly.

There must be one source of parent timeline ordering. Do not merge two unrelated
client clocks.

### 6.3 Workflow origin

Persist:

- origin parent message id
- origin turn id when available
- latest parent decision sequence/version

This makes retries and restart recovery deterministic.

## 7. Server architecture

### 7.1 Add `TeamOrchestratorService`

Responsibilities:

- Start a workflow from a canonical parent turn.
- Append parent activities for lifecycle transitions.
- Launch lead/executor/reviewer through `TeamRunCoordinator`.
- Decide the next workflow action.
- Project final outcomes back to the parent thread.
- Remain independent from web UI assumptions.

Do not make the web client synthesize lifecycle activities.

### 7.2 Refactor `TeamRunCoordinator`

Keep provider dispatch and workspace evidence responsibilities, but change event
handling:

- Persist every meaningful provider event into the run transcript.
- Accumulate assistant text per provider session.
- On lead completion, always persist the raw lead response.
- Validate structured plan separately.
- On validation failure:
  - mark lead run failed or extraction-failed;
  - move workflow to a retryable blocked/paused state;
  - append `team.plan.failed` parent activity;
  - never leave the workflow in `planning`.
- Emit parent summaries at bounded intervals or meaningful state transitions.
- Retain full details only in run detail.

### 7.3 Plan extraction

Implement a separate pure `TeamPlanExtractor`:

1. Parse strict JSON fence.
2. If invalid, parse the documented Markdown fallback.
3. Validate non-empty title, brief, acceptance criteria, paths, commands, and
   dependency ordinals.
4. Record extraction diagnostics.
5. Optionally request one structured reformat turn from the same lead session.
6. If still invalid, surface retry to the user.

Test extraction independently from provider execution.

### 7.4 Parent projection

Introduce `TeamParentActivityProjector` or extend the existing orchestration
projector.

It consumes durable team events and emits canonical parent activities for:

- planning started
- plan proposed/failed
- user approval/rejection
- child run started/blocked/completed
- verification
- review
- repair
- final completion/failure

Projectors must be idempotent. Use event sequence or event id as the receipt key.

### 7.5 Child transcript ingestion

Map provider runtime events:

- `content.delta` → buffered assistant entry
- item/task/tool/hook events → tool/status entry
- request opened/resolved → approval entry
- user input requested/resolved → question entry
- usage → usage field/artifact
- runtime warning/error → error entry
- turn completion → settle assistant entry and run status

Apply size bounds and secret-safe serialization.

### 7.6 Direct child messages

`messageRun` must:

1. Verify parent thread owns the child run.
2. Verify run is live and provider supports messaging.
3. Persist a transcript `user-message`.
4. Send to the same native provider session.
5. Persist provider response events into that run transcript.
6. Emit a concise parent activity only when the message changes status, scope,
   or outcome.

### 7.7 Restart recovery

On startup:

- reconcile live provider sessions;
- retain queryable transcript history;
- mark orphaned active runs interrupted;
- release writer leases;
- append parent blocked/interrupted activity;
- allow retry from parent or child surface.

## 8. Web architecture

### 8.1 Composer mode

Modify the main composer used by `ChatView.tsx`.

Add a compact mode control beside provider/model controls:

```text
[Single agent ▾]  or  [Team ▾]
```

Team configuration belongs in this popover. Persist the last local selection per
environment/project, but do not silently change existing threads to Team mode.

On send:

1. Execute the normal canonical user-message/turn path.
2. If mode is Team, call `team.startFromParentTurn` with the resulting message id
   and selected profiles.
3. Clear the composer normally.
4. Render startup failure inline without losing the user message.

Avoid duplicating the full send pipeline. Extract a small post-user-message
dispatch hook if necessary.

### 8.2 Parent timeline components

Add focused entries under `apps/web/src/components/chat/team/`:

- `TeamPlanningEntry`
- `TeamPlanProposalEntry`
- `TeamRunProgressEntry`
- `TeamReviewEntry`
- `TeamWorkflowCompletionEntry`
- `TeamWorkflowFailureEntry`

Render them through `MessagesTimeline`, ordered with existing messages and
activities.

Required inline actions:

- Open child
- Review/edit/approve plan
- Ask lead to revise
- Retry
- Pause/resume
- Cancel
- View diff/evidence

Remove the permanent banner-style `TeamTimelineCard` once canonical entries are
rendered correctly.

### 8.3 Team panel

Refactor `TeamPanel.tsx` into a control/audit surface:

- No primary goal textarea.
- No initial workflow creation form.
- Show empty guidance: “Start a Team turn from the main composer.”
- Workflow/task tree.
- Current child runs.
- Provider/model labels.
- Verification and review summaries.
- Pause/resume/cancel/retry.
- Open child transcript.

### 8.4 Child run surface

Add a new right-panel surface:

```ts
{
  kind: "team-run";
  workflowId;
  runId;
}
```

Implement:

- `TeamRunPanel`
- `TeamRunTranscript`
- `TeamRunComposer`
- provider approval and question cards
- parent/task breadcrumb
- role/provider/model/status header

Opening a child must not navigate away from the parent thread.

### 8.5 Query model

Add:

- workflow shell query for parent cards/panel badge
- workflow detail query while Team panel is open
- run detail query only while a child surface is open

Prefer event/subscription invalidation. Short polling may remain as a fallback,
not the primary architecture.

### 8.6 Error UX

Every lifecycle state needs explicit copy and action:

- provider unavailable
- provider authentication missing
- plan extraction failed
- approval required
- question waiting
- verification failed
- scope violation
- repair limit reached
- child interrupted after restart

Never show only `planning · 0/0`.

## 9. Implementation phases

Terra must complete phases in order and keep each phase buildable.

### Phase 1: backend truth and failure correctness

- Add workflow origin linkage.
- Add transcript contracts/table/repository/query.
- Extract and test plan parsing.
- Ensure all lead terminal paths leave `planning`.
- Persist raw lead response and extraction errors.
- Add run ownership validation tests.

Exit criteria:

- A failed lead run produces a retryable workflow state and parent activity.
- A successful lead run produces validated work items.
- Child transcript survives restart.

### Phase 2: canonical parent activities

- Add team activity contracts.
- Add idempotent team-to-parent projector.
- Project plan, run, verification, review, repair, and final events.
- Add snapshot/replay tests.

Exit criteria:

- Parent thread query returns correctly ordered team activities after restart.
- No UI polling is required to invent lifecycle state.

### Phase 3: main-composer Team mode

- Add Single/Team mode control.
- Move role/profile settings into its popover.
- Start workflow from the normal user message.
- Preserve single-agent send behavior.
- Remove workflow creation responsibility from Team panel.

Exit criteria:

- User can start Team mode without opening the right panel.
- The original user message remains a normal parent message.

### Phase 4: inline parent experience

- Render all parent team activities in `MessagesTimeline`.
- Add inline plan editing and approval.
- Add progress, review, retry, and completion actions.
- Remove the banner approximation after parity.

Exit criteria:

- The complete happy path is understandable and operable from main chat.

### Phase 5: first-class child conversation

- Add team-run surface type.
- Add run detail RPC/query.
- Render transcript/tool/approval/question entries.
- Add direct child composer.
- Add parent/task breadcrumb and return action.

Exit criteria:

- User can inspect and directly message a Claude/Codex/etc. child without
  changing the parent provider binding.

### Phase 6: hardening and release

- Restart recovery UI.
- Provider capability fallbacks.
- Size/redaction bounds.
- Usage/cost presentation.
- Responsive layout and accessibility.
- Full regression suite and desktop smoke test.
- Update architecture documentation and remove obsolete claims.

Exit criteria:

- Definition of done below passes on a packaged desktop build.

## 10. Required tests

### Contracts

- Activity and transcript round trips.
- Invalid run ownership and malformed plan payloads.
- Backward compatibility for threads without team state.

### Server

- Lead success and all failure paths.
- JSON and Markdown plan extraction.
- Parent activity idempotency and ordering.
- Run transcript ingestion.
- Direct child message routing.
- Approval/question routing to exact child.
- Child binding never replaces parent binding.
- Restart reconciliation.
- Verification and scope gate.
- Repair limit.

### Web

- Team mode off preserves current composer behavior.
- Team mode starts from a normal message.
- Inline plan approval/revision.
- Progress/review/failure rendering.
- Team panel is control-only.
- Child surface navigation and transcript.
- Direct child send.
- Approval/question response.
- Responsive and keyboard-accessible controls.

### End-to-end

1. Start a parent thread on Claude.
2. Send a Team-mode goal.
3. Lead plan appears inline.
4. Approve two work items.
5. Codex executor edits the workspace.
6. Claude reviewer requests a repair.
7. Executor repairs.
8. Reviewer approves.
9. Open executor child and send a direct clarification.
10. Final lead result appears in the parent conversation.
11. Restart Pathfinder and confirm workflow/transcripts remain inspectable.
12. Send a normal single-agent turn and confirm manual provider switching still
    transfers context.

## 11. Validation commands

Use the installed repository toolchain:

```bash
corepack pnpm exec vp check --fix <changed-files>
corepack pnpm -C apps/server typecheck
corepack pnpm -C apps/web typecheck
corepack pnpm exec vp test run <focused-test-files>
corepack pnpm -C apps/server build:bundle
corepack pnpm -C apps/web build
corepack pnpm -C apps/desktop smoke-test
```

Do not run interactive dependency reinstall commands. Do not leave detached
background terminals.

## 12. Definition of done

- Team mode starts from the main composer.
- The parent user message is canonical and visible.
- Lead planning output and failures appear inline.
- Plan approval/revision is operable from main chat.
- Child sessions are provider-native and independently bound.
- Child transcripts are durable and queryable.
- User can open and directly chat with a child.
- Important child progress returns to the parent timeline.
- Detailed child token/tool streams do not clutter the parent.
- Reviewer uses actual diff and verification evidence.
- Repair loops are bounded.
- Restart recovery is actionable.
- Team panel is a control/audit view, not the primary conversation.
- Single-agent threads and manual provider switching remain unchanged.
- Focused tests, typechecks, production builds, and desktop smoke tests pass.

## 13. Terra implementation rules

- Do not claim completion based only on contracts or backend data points.
- Do not leave lifecycle states without a visible recovery action.
- Do not create a parallel fake chat system; integrate with canonical messages
  and activities.
- Do not expose raw JSON as the primary transcript experience.
- Do not duplicate parent messages into every child without applying the bounded
  handoff policy.
- Do not broaden provider permissions.
- Do not stop after a phase while code is left partially wired. Complete the
  phase's server, transport, UI, and tests together.
- Update this file with an implementation checklist and exact validation results
  before declaring the feature complete.
