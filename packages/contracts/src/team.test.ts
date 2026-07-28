import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { TeamRespondRunApprovalInput, TeamRespondRunUserInputInput, TeamWorkItem } from "./team.ts";

describe("team orchestration contracts", () => {
  it("decodes approved verification commands on work items", () => {
    const item = Schema.decodeUnknownSync(TeamWorkItem)({
      id: "work_one",
      workflowId: "team_one",
      ordinal: 0,
      title: "Implement",
      brief: "Implement the feature",
      acceptanceCriteria: [{ id: "criterion_0", text: "It works", required: true }],
      allowedPaths: ["apps/server"],
      verificationCommands: ["corepack pnpm --filter t3 typecheck"],
      dependencyIds: [],
      status: "ready",
      activeRunId: null,
      repairAttempt: 0,
      createdAt: "2026-07-28T00:00:00.000Z",
      updatedAt: "2026-07-28T00:00:00.000Z",
    });
    expect(item.verificationCommands).toEqual(["corepack pnpm --filter t3 typecheck"]);
  });

  it("decodes run-scoped approval and structured answers", () => {
    expect(
      Schema.decodeUnknownSync(TeamRespondRunApprovalInput)({
        threadId: "thread-one",
        runId: "run_one",
        requestId: "request-one",
        decision: "accept",
      }).decision,
    ).toBe("accept");
    expect(
      Schema.decodeUnknownSync(TeamRespondRunUserInputInput)({
        threadId: "thread-one",
        runId: "run_one",
        requestId: "request-one",
        answers: { framework: "Effect" },
      }).answers,
    ).toEqual({ framework: "Effect" });
  });
});
