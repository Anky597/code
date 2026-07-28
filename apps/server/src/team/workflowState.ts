import type { TeamWorkItemStatus, TeamWorkflowStatus } from "@t3tools/contracts";

const workflowTransitions: Readonly<Record<TeamWorkflowStatus, ReadonlySet<TeamWorkflowStatus>>> = {
  draft: new Set(["planning", "cancelled"]),
  planning: new Set(["awaiting-user-approval", "failed", "cancelled"]),
  "awaiting-user-approval": new Set(["running", "cancelled"]),
  running: new Set(["awaiting-final-review", "paused", "failed", "cancelled"]),
  "awaiting-final-review": new Set(["running", "completed", "failed", "cancelled"]),
  completed: new Set(),
  paused: new Set(["running", "cancelled"]),
  cancelled: new Set(),
  failed: new Set(),
};

const workItemTransitions: Readonly<Record<TeamWorkItemStatus, ReadonlySet<TeamWorkItemStatus>>> = {
  draft: new Set(["ready", "cancelled"]),
  ready: new Set(["implementing", "blocked", "cancelled"]),
  blocked: new Set(["ready", "cancelled", "failed"]),
  implementing: new Set(["awaiting-verification", "blocked", "failed", "cancelled"]),
  "awaiting-verification": new Set(["awaiting-review", "changes-requested", "failed", "cancelled"]),
  "awaiting-review": new Set(["approved", "changes-requested", "blocked", "failed", "cancelled"]),
  "changes-requested": new Set(["implementing", "blocked", "failed", "cancelled"]),
  approved: new Set(),
  cancelled: new Set(),
  failed: new Set(),
};

export function canTransitionWorkflow(from: TeamWorkflowStatus, to: TeamWorkflowStatus): boolean {
  return workflowTransitions[from].has(to);
}

export function canTransitionWorkItem(from: TeamWorkItemStatus, to: TeamWorkItemStatus): boolean {
  return workItemTransitions[from].has(to);
}

export function nextReadyWorkItem<
  T extends {
    status: TeamWorkItemStatus;
    dependencyIds: readonly string[];
    id: string;
    ordinal: number;
  },
>(workItems: readonly T[]): T | null {
  const byId = new Map(workItems.map((item) => [item.id, item]));
  return (
    workItems
      .filter(
        (item) =>
          item.status === "ready" &&
          item.dependencyIds.every((id) => byId.get(id)?.status === "approved"),
      )
      .toSorted((left, right) => left.ordinal - right.ordinal)[0] ?? null
  );
}
