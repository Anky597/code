import { describe, expect, it } from "vite-plus/test";

import { parseLeadPlan } from "./TeamRunCoordinator.ts";

describe("TeamRunCoordinator plan parsing", () => {
  it("preserves approved verification commands and dependencies", () => {
    const plan = parseLeadPlan(`\`\`\`json
[
  {
    "title": "Implement contracts",
    "brief": "Add the durable contract",
    "acceptanceCriteria": ["Contract decodes"],
    "allowedPaths": ["packages/contracts"],
    "verificationCommands": ["corepack pnpm --filter @t3tools/contracts test"],
    "dependencyOrdinals": []
  }
]
\`\`\``);

    expect(plan).toEqual([
      {
        title: "Implement contracts",
        brief: "Add the durable contract",
        acceptanceCriteria: ["Contract decodes"],
        allowedPaths: ["packages/contracts"],
        verificationCommands: ["corepack pnpm --filter @t3tools/contracts test"],
        dependencyOrdinals: [],
      },
    ]);
  });

  it("rejects malformed non-array plans", () => {
    expect(parseLeadPlan('{"title":"not-an-array"}')).toBeNull();
    expect(parseLeadPlan("not json")).toBeNull();
  });
});
