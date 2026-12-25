import { sql } from "drizzle-orm"
import { Context, Effect, Semaphore } from "effect"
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

const reservations = new WeakMap<Database.Interface["db"], Map<string, number>>()
const lock = Semaphore.makeUnsafe(1)

export const Reservation = Context.Reference<number>("@opencode/SessionBudget/Reservation", {
  defaultValue: () => {
    const value = Number(process.env.OPENCODE_SESSION_REQUEST_RESERVE_USD ?? 0)
    return Number.isFinite(value) && value >= 0 ? value : Infinity
  },
})

// UNION deduplicates both directions of each edge, including malformed parent cycles.
const balance = Effect.fnUntraced(function* (db: Database.Interface["db"], id: SessionSchema.ID) {
  const limit = yield* Limit
  if (limit === undefined) return
  const row = yield* db
    .get<{ spent: number; ids: string }>(
      sql`
    WITH RECURSIVE tree(id, parent_id, cost) AS (
      SELECT id, parent_id, cost FROM session_v2 WHERE id = ${id}
      UNION
      SELECT s.id, s.parent_id, s.cost FROM session_v2 s
      JOIN tree t ON s.id = t.parent_id OR s.parent_id = t.id
    )
    SELECT COALESCE(SUM(MAX(cost, 0)), 0) AS spent, json_group_array(id) AS ids FROM tree
  `,
    )
    .pipe(Effect.orDie)
  const ids = row ? (JSON.parse(row.ids) as string[]) : []
  const active = reservations.get(db)
  const reserved = ids.reduce((total, key) => total + (active?.get(key) ?? 0), 0)
  return { limit, reserved, recorded: row?.spent ?? 0, spent: ids.length && row ? row.spent + reserved : Infinity }
})

export const status = Effect.fnUntraced(function* (db: Database.Interface["db"], id: SessionSchema.ID) {
  const available = yield* balance(db, id)
  if (!available) return
  const estimate = yield* Reservation
  return {
    limit: available.limit,
    recorded: available.recorded,
    reserved: available.reserved,
    estimate: Number.isFinite(estimate) ? estimate : null,
    blocked: available.spent >= available.limit || available.spent + estimate > available.limit,
  }
})

export function withReservation<A, E, R, B, F, S>(
  db: Database.Interface["db"],
  id: SessionSchema.ID,
  work: Effect.Effect<A, E, R> | ((release: Effect.Effect<void>) => Effect.Effect<A, E, R>),
  denied: Effect.Effect<B, F, S>,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const amount = yield* Reservation
      let reserved = false
      const release = lock
        .withPermit(
          Effect.sync(() => {
            if (!reserved) return
            reserved = false
            const active = reservations.get(db)
            const remaining = (active?.get(id) ?? 0) - amount
            if (remaining > 0) active?.set(id, remaining)
            else active?.delete(id)
          }),
        )
        .pipe(Effect.uninterruptible)
      const accepted = yield* Effect.acquireRelease(
        lock.withPermit(
          Effect.gen(function* () {
            const available = yield* balance(db, id)
            if (!available) return "unlimited" as const
            if (available.spent >= available.limit || available.spent + amount > available.limit)
              return "denied" as const
            if (amount === 0) return "unlimited" as const
            const active = reservations.get(db) ?? new Map<string, number>()
            reservations.set(db, active)
            active.set(id, (active.get(id) ?? 0) + amount)
            reserved = true
            return "reserved" as const
          }),
        ),
        () => release,
      )
      if (accepted === "denied") return yield* denied
      return yield* typeof work === "function" ? work(release) : work
    }),
  )
}

export const failure = { type: "budget-exhausted", message: "Recorded session tree cost reached the server budget." }
