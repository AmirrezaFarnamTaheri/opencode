import { expect } from "bun:test"
import path from "path"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Environment } from "@opencode/core/environment/index"
import { ProjectNotes } from "@opencode/core/instructions/project-notes"
import { readInitial, readUpdate } from "../lib/instructions"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

it.effect("only recalls shared notes for this worktree and withdraws them at expiry", () =>
  Effect.gen(function* () {
    const environment = Environment.make(Environment.localID, Environment.makeMemoryDriver(), { local: true, path })
    const config = path.resolve("config")
    const directory = path.resolve("repo")
    const source = ProjectNotes.make(environment, config, directory)
    const file = path.join(config, "project-notes.json")
    const now = 1_800_000_000_000
    yield* TestClock.setTime(now)
    const write = (value: unknown) => environment.files.write(file, new TextEncoder().encode(JSON.stringify(value)))
    expect((yield* readInitial(source)).text).toBe("")
    yield* write([
      { directory, title: "Runtime", text: "Use Bun 1.4", shared: true, expiresAt: now + 1000 },
      { directory, title: "Runtime", text: "Use Bun 1.4", shared: true, expiresAt: now + 1000 },
      { directory, title: "Private", text: "Private content", shared: false },
      { directory: path.resolve("other"), title: "Other", text: "Other worktree", shared: true },
    ])
    const active = yield* readInitial(source)
    expect(active.text).toContain(file)
    expect(active.text.split("Use Bun 1.4")).toHaveLength(2)
    expect(active.text).not.toContain("Private content")
    expect(active.text).not.toContain("Other worktree")

    yield* TestClock.setTime(now + 1000)
    const expired = yield* readUpdate(source, active)
    expect(expired.text).toBe("The previously shared project notes no longer apply.")
    expect((yield* readInitial(source)).text).toBe("")

    yield* write([{ directory, title: "Runtime", text: "Malformed deadline", shared: true, expiresAt: "tomorrow" }])
    expect((yield* readInitial(source)).text).toBe("")
  }),
)
