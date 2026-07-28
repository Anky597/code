import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE projection_team_work_items
    ADD COLUMN verification_commands_json TEXT NOT NULL DEFAULT '[]'
  `;
});
