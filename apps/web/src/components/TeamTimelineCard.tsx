import type { ScopedThreadRef } from "@t3tools/contracts";
import { Bot, ChevronRight } from "lucide-react";
import { useEffect } from "react";

import { Button } from "~/components/ui/button";
import { useEnvironmentQuery } from "~/state/query";
import { teamEnvironment } from "~/state/team";

export function TeamTimelineCard({
  threadRef,
  onOpen,
}: {
  threadRef: ScopedThreadRef;
  onOpen: () => void;
}) {
  const snapshot = useEnvironmentQuery(
    teamEnvironment.workflow({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  useEffect(() => {
    const interval = window.setInterval(snapshot.refresh, 2_000);
    return () => window.clearInterval(interval);
  }, [snapshot.refresh]);
  if (!snapshot.data) return null;

  const approved = snapshot.data.workItems.filter((item) => item.status === "approved").length;
  const activeRun = snapshot.data.runs
    .toReversed()
    .find((run) =>
      ["queued", "starting", "running", "awaiting-provider-input"].includes(run.status),
    );
  const latestDecision = snapshot.data.artifacts
    .toReversed()
    .find((artifact) => artifact.kind === "decision");
  const latestPlan = snapshot.data.artifacts
    .toReversed()
    .find((artifact) => artifact.kind === "plan" || artifact.kind === "user-goal");
  const decisionPayload =
    latestDecision?.payload && typeof latestDecision.payload === "object"
      ? (latestDecision.payload as { type?: string; message?: string })
      : null;

  return (
    <div className="mx-auto mt-3 flex w-[min(760px,calc(100%-24px))] items-center gap-3 rounded-lg border bg-card px-3 py-2 shadow-sm">
      <Bot className="size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          Team · {snapshot.data.workflow.status.replaceAll("-", " ")}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {approved}/{snapshot.data.workItems.length} tasks approved
          {activeRun ? ` · ${activeRun.role} ${activeRun.status.replaceAll("-", " ")}` : ""}
        </p>
        {decisionPayload?.type === "team.plan.failed" ? (
          <p className="truncate text-xs text-destructive">
            Plan needs attention · {decisionPayload.message ?? "Lead plan could not be parsed"}
          </p>
        ) : latestPlan && snapshot.data.workflow.status === "planning" ? (
          <p className="truncate text-xs text-muted-foreground">
            Lead is planning from this request…
          </p>
        ) : null}
      </div>
      <Button size="sm" variant="ghost" onClick={onOpen}>
        Open <ChevronRight className="ml-1 size-3.5" />
      </Button>
    </div>
  );
}
