import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "../NodeSqliteClient.ts";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layerMemory()));

layer("036_TeamVerificationCommands", (it) => {
  it.effect("adds durable approved verification commands to team work items", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 35 });
      yield* runMigrations({ toMigrationInclusive: 36 });

      const columns = yield* sql<{ readonly name: string; readonly dfltValue: string | null }>`
        SELECT name, dflt_value AS "dfltValue"
        FROM pragma_table_info('projection_team_work_items')
      `;
      const verificationColumn = columns.find(
        (column) => column.name === "verification_commands_json",
      );
      assert.isDefined(verificationColumn);
      assert.strictEqual(verificationColumn?.dfltValue, "'[]'");
    }),
  );
});
