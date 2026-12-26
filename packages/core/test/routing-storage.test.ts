import { available, usage } from "@opencode/util/account-routing"
import { expect, test } from "bun:test"
import { Effect } from "effect"
import path from "node:path"
import { Credential } from "@opencode/core/credential"
import { CredentialTable } from "@opencode/core/credential/sql"
import { Integration } from "@opencode/core/integration"
import { Database } from "@opencode/core/database/database"
import { Global } from "@opencode/util/global"
import { tmpdir } from "./fixture/tmpdir"
import { render as glob } from "@opencode/core/tool/plugin/glob"
import { render } from "@opencode/core/tool/plugin/grep"

test("saved keys and active selection survive reopening the database with startup migrations", async () => {
  await using root = await tmpdir()
  const file = path.join(root.path, "opencode.db")
  const open = (seed: boolean) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Database.Service
        if (seed)
          yield* db.insert(CredentialTable).values(
            ["alpha", "beta"].map((key, i) => ({
              id: Credential.ID.create(),
              label: key,
              integration_id: Integration.ID.make("test"),
              active: i === 0,
              value: Credential.Key.make({ type: "key", key }),
            })),
          )
        return yield* db.select().from(CredentialTable).orderBy(CredentialTable.label)
      }).pipe(
        Effect.provide(Database.layer({ path: file })),
        Effect.provideService(Global.Service, Global.make({ data: root.path })),
      ),
    )
  const initial = await open(true)
  expect(initial).toHaveLength(2)
  expect(await open(false)).toEqual(initial)
})
test("compact grep returns unique paths without source text and signals partial results", () => {
  const rows = ["a.ts", "a.ts", "b.ts"].map((path) => ({
    entry: { path },
    text: "private source",
    submatches: [],
    line: 1,
  })) as unknown as Parameters<typeof render>[0]
  expect(render(rows, false, 100, true)).toEqual({ content: "a.ts\nb.ts", truncated: false })
  expect(render(rows, true, 100, true).content).toContain("Partial")
})
test("least-used and priority respect off switches, rate limits and reset time", () => {
  const ids = ["used", "resting", "off", "fresh"]
  usage.record("used", 23, false)
  usage.record("resting", 0, true, 5000)
  const until = usage.get("resting").until
  expect(available(ids, { strategy: "least-used", off: ["off"] }, until - 1)).toEqual(["fresh"])
  expect(available(ids, { strategy: "priority", off: ["off"] }, until - 1)).toEqual(["used", "fresh"])
  expect(available(ids, { strategy: "round-robin", off: ["off"] }, until)).toEqual(["used", "resting", "fresh"])
  expect(available(ids, { strategy: "round-robin", off: ids })).toEqual([])
})
test("glob respects UTF-8 output caps and never cuts a path in half", () => {
  const entries = Array.from({ length: 80 }, (_, i) => ({ path: "src/日本語" + i + ".ts" })) as unknown as Parameters<
    typeof glob
  >[0]
  const result = glob(entries, false, 160)
  expect(result.truncated).toBe(true)
  expect(Buffer.byteLength(result.content)).toBeLessThanOrEqual(160)
  expect(result.content).toContain("src/日本語0.ts")
  expect(result.content).toContain("Results are truncated")
  expect(Buffer.byteLength(glob(entries, false, 5).content)).toBeLessThanOrEqual(5)
})
