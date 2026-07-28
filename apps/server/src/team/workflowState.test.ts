import { describe, expect, it } from "vite-plus/test";
import {
  canTransitionWorkItem,
  canTransitionWorkflow,
  nextReadyWorkItem,
} from "./workflowState.ts";

describe("team workflow state", () => {
  it("allows only explicit workflow transitions", () => {
    expect(canTransitionWorkflow("planning", "awaiting-user-approval")).toBe(true);
    expect(canTransitionWorkflow("completed", "running")).toBe(false);
  });
  it("requires approved dependencies before selecting work", () => {
    const first = { id: "one", ordinal: 1, status: "approved" as const, dependencyIds: [] };
    const second = { id: "two", ordinal: 2, status: "ready" as const, dependencyIds: ["one"] };
    expect(nextReadyWorkItem([first, second])).toBe(second);
    expect(canTransitionWorkItem("awaiting-review", "changes-requested")).toBe(true);
    expect(canTransitionWorkItem("approved", "implementing")).toBe(false);
  });
});
