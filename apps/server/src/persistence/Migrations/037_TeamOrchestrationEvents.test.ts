import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "../NodeSqliteClient.ts";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layerMemory()));

layer("037_TeamOrchestrationEvents", (it) => {
  it.effect("records workflow lifecycle changes through database triggers", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 37 });
      const now = "2026-07-28T00:00:00.000Z";
      yield* sql`
        INSERT INTO projection_team_workflows (
          workflow_id, thread_id, title, status, profiles_json,
          max_repair_attempts, created_at, updated_at, completed_at
        ) VALUES (
          'team_test', 'thread-test', 'Test workflow', 'planning', '{}',
          2, ${now}, ${now}, NULL
        )
      `;
      yield* sql`
        UPDATE projection_team_workflows
        SET status = 'awaiting-user-approval', updated_at = ${now}
        WHERE workflow_id = 'team_test'
      `;

      const events = yield* sql<{ readonly eventType: string }>`
        SELECT event_type AS "eventType"
        FROM team_orchestration_events
        WHERE workflow_id = 'team_test'
        ORDER BY sequence
      `;
      assert.deepStrictEqual(
        events.map((event) => event.eventType),
        ["team.workflow.created", "team.workflow.status-changed"],
      );
    }),
  );
});
