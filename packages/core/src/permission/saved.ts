export * as PermissionSaved from "./saved.js"

import { eq } from "drizzle-orm"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import type { Project } from "@opencode/schema/project"
import { Database } from "../database/database.js"
import { isUniqueViolation } from "../database/errors.js"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { PermissionTable } from "./sql.js"
import { PermissionSaved } from "@opencode/schema/permission-saved"

// Only the server operator can set a maximum age. Repository settings cannot extend it.
export const MaxAge = Context.Reference<number | undefined>("@opencode/PermissionSaved/MaxAge", {
  defaultValue: () => {
    const raw = process.env.OPENCODE_SAVED_PERMISSION_MAX_AGE_MS
    if (raw === undefined) return undefined
    const age = Number(raw)
    return Number.isSafeInteger(age) && age > 0 ? age : 0
  },
})

export const ActionAges = Context.Reference<ReadonlyMap<string, number>>("@opencode/PermissionSaved/ActionAges", {
  defaultValue: () => {
    const raw = process.env.OPENCODE_PERMISSION_ACTION_AGES_MS
    if (raw === undefined) return new Map()
    try {
      const ages = JSON.parse(raw)
      if (
        ages &&
        typeof ages === "object" &&
        !Array.isArray(ages) &&
        Object.values(ages).every((value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
      )
        return new Map<string, number>(Object.entries(ages))
    } catch {
      // Invalid policy must never make saved approvals last longer.
    }
    return new Map([["*", 0]])
  },
})

export const ID = PermissionSaved.ID
export type ID = typeof ID.Type

export const Info = PermissionSaved.Info
export type Info = typeof Info.Type

export interface ListInput {
  readonly requestedAction?: string
  readonly includeInactive?: boolean
  readonly projectID?: Project.ID
}

export interface AddInput {
  readonly projectID: Project.ID
  readonly action: string
  readonly resources: readonly string[]
}

export interface UpdateInput {
  readonly id: ID
  readonly action?: string
  readonly resource?: string
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("PermissionSaved.NotFoundError", {
  id: ID,
}) {}

export class ConflictError extends Schema.TaggedError<ConflictError>()("PermissionSaved.ConflictError", {
  id: ID,
  action: Schema.String,
  resource: Schema.String,
}) {}

export interface Interface {
  readonly list: (input?: ListInput) => Effect.Effect<ReadonlyArray<Info>>
  readonly add: (input: AddInput) => Effect.Effect<void>
  readonly update: (input: UpdateInput) => Effect.Effect<Info, NotFoundError | ConflictError>
  readonly remove: (id: ID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/PermissionSaved") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db

    const list = Effect.fnUntraced(function* (input?: ListInput) {
      const rows = yield* db
        .select()
        .from(PermissionTable)
        .where(input?.projectID ? eq(PermissionTable.project_id, input.projectID) : undefined)
        .all()
        .pipe(Effect.orDie)
      const age = yield* MaxAge
      const ages = yield* ActionAges
      if (input?.includeInactive || (age === undefined && !ages.size)) return rows.map(info)
      const now = Date.now()
      return rows
        .filter((row) => {
          const limit = Math.min(
            age ?? Infinity,
            ages.get("*") ?? Infinity,
            ages.get(row.action) ?? Infinity,
            ages.get(input?.requestedAction ?? row.action) ?? Infinity,
          )
          return row.time_updated <= now && now - row.time_updated < limit
        })
        .map(info)
    })

    const add = Effect.fn("PermissionSaved.add")(function* (input: AddInput) {
      if (!input.resources.length) return
      yield* db
        .insert(PermissionTable)
        .values(
          input.resources.map((resource) => ({
            id: ID.create(),
            project_id: input.projectID,
            action: input.action,
            resource,
          })),
        )
        .onConflictDoUpdate({
          target: [PermissionTable.project_id, PermissionTable.action, PermissionTable.resource],
          set: { time_updated: Date.now() },
        })
        .run()
        .pipe(Effect.orDie)
    })

    const update = Effect.fn("PermissionSaved.update")(function* (input: UpdateInput) {
      const current = yield* db
        .select()
        .from(PermissionTable)
        .where(eq(PermissionTable.id, input.id))
        .get()
        .pipe(Effect.orDie)
      if (!current) return yield* new NotFoundError({ id: input.id })
      const action = input.action ?? current.action
      const resource = input.resource ?? current.resource
      // The unique index rejects an edit that duplicates another saved permission in the project.
      const updated = yield* db
        .update(PermissionTable)
        .set({ action, resource })
        .where(eq(PermissionTable.id, input.id))
        .returning()
        .get()
        .pipe(
          Effect.catchIf(isUniqueViolation, () => new ConflictError({ id: input.id, action, resource })),
          Effect.catchTag("EffectDrizzleQueryError", (error) => Effect.die(error)),
        )
      if (!updated) return yield* new NotFoundError({ id: input.id })
      return info(updated)
    })

    const remove = Effect.fn("PermissionSaved.remove")(function* (id: ID) {
      yield* db.delete(PermissionTable).where(eq(PermissionTable.id, id)).run().pipe(Effect.orDie)
    })

    return Service.of({ list, add, update, remove })
  }),
)

const info = (row: typeof PermissionTable.$inferSelect): Info => ({
  id: row.id,
  projectID: row.project_id,
  action: row.action,
  resource: row.resource,
  time: {
    created: DateTime.makeUnsafe(row.time_created),
    updated: DateTime.makeUnsafe(row.time_updated),
  },
})

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node] })
