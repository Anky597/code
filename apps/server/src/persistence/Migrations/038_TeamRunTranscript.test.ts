import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "../NodeSqliteClient.ts";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layerMemory()));

layer("038_TeamRunTranscript", (it) => {
  it.effect("creates the ordered child transcript table", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 38 });
      yield* sql`
        INSERT INTO projection_team_run_transcript_entries
          (entry_id, workflow_id, run_id, sequence, kind, payload_json, created_at)
        VALUES
          ('artifact_entry', 'team_test', 'run_test', 0, 'assistant-message', '{"text":"hello"}', '2026-07-28T00:00:00.000Z')
      `;
      const rows = yield* sql<{ readonly sequence: number }>`
        SELECT sequence FROM projection_team_run_transcript_entries
        WHERE run_id = 'run_test' ORDER BY sequence
      `;
      assert.deepStrictEqual(rows, [{ sequence: 0 }]);
    }),
  );
});
