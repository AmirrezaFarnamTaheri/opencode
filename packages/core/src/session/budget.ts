import { sql } from "drizzle-orm"
import { Context, Effect } from "effect"
import type { Database } from "../database/database.js"
import type { SessionSchema } from "./schema.js"

export const Limit = Context.Reference<number | undefined>("@opencode/SessionBudget/Limit", {
  defaultValue: () => {
    const raw = process.env.OPENCODE_SESSION_TREE_BUDGET_USD
    if (raw === undefined) return undefined
    const limit = Number(raw)
    return Number.isFinite(limit) && limit >= 0 ? limit : 0
  },
})

// UNION deduplicates both directions of each edge, including malformed parent cycles.
export const exhausted = Effect.fnUntraced(function* (db: Database.Interface["db"], id: SessionSchema.ID) {
  const limit = yield* Limit
  if (limit === undefined) return false
  const row = yield* db
    .get<{ spent: number }>(
      sql`
    WITH RECURSIVE tree(id, parent_id, cost) AS (
      SELECT id, parent_id, cost FROM session_v2 WHERE id = ${id}
      UNION
      SELECT s.id, s.parent_id, s.cost FROM session_v2 s
      JOIN tree t ON s.id = t.parent_id OR s.parent_id = t.id
    )
    SELECT COALESCE(SUM(MAX(cost, 0)), 0) AS spent FROM tree
  `,
    )
    .pipe(Effect.orDie)
  return !row || row.spent >= limit
})

export const failure = { type: "budget-exhausted", message: "Recorded session tree cost reached the server budget." }
