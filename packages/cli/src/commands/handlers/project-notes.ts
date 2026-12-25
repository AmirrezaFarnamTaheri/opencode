import path from "node:path"
import { EOL } from "node:os"
import { Clock, Effect, FileSystem, Option, Schema } from "effect"
import { Notes, filename, maxBytes } from "@opencode/schema/project-notes"
import { Flock } from "@opencode/util/flock"
import { Global } from "@opencode/util/global"
import { sameDirectory } from "@opencode/util/path"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

const decode = Schema.decodeUnknownEffect(Notes)

export default Runtime.handler(
  Commands.commands["project-notes"],
  Effect.fn("cli.project-notes")(function* (input) {
    const title = Option.getOrUndefined(input.title)
    const text = Option.getOrUndefined(input.text)
    const days = Option.getOrUndefined(input.days)
    const terms = Option.getOrElse(input.query, () => "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
    if (terms.length && !input.recall) return yield* Effect.fail(new Error("Search requires --recall"))
    const actions = [text !== undefined, input.share, input.unshare, input.forget].filter(Boolean).length
    if (input.recall && actions) return yield* Effect.fail(new Error("Recall is read-only"))
    if (actions > 1 || (actions === 1 && title === undefined) || (days !== undefined && !input.share))
      return yield* Effect.fail(new Error("Choose one action with --title. Use --days with --share."))

    const fs = yield* FileSystem.FileSystem
    const global = yield* Global.Service
    const directory = yield* fs.realPath(path.resolve(Option.getOrElse(input.directory, () => process.cwd())))
    const file = path.join(global.config, filename)
    const matches = (note: (typeof Notes.Type)[number]) => sameDirectory(note.directory, directory)
    const read = fs.readFileString(file).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("[]")),
      Effect.flatMap(decode),
    )
    if (actions === 0) {
      if (input.recall) {
        const now = yield* Clock.currentTimeMillis
        const data = yield* fs
          .readFileString(file)
          .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("[]")))
        const notes = Buffer.byteLength(data) > maxBytes ? [] : yield* decode(data).pipe(Effect.orElseSucceed(() => []))
        const shared = notes.filter(
          (note) =>
            matches(note) &&
            note.shared &&
            terms.every((word) => (note.title + " " + note.text).toLowerCase().includes(word)) &&
            (title === undefined || note.title === title) &&
            (note.expiresAt === undefined || note.expiresAt > now),
        )
        process.stdout.write(JSON.stringify({ source: file, directory, notes: shared }, null, 2) + EOL)
        return
      }
      const notes = yield* read
      process.stdout.write(
        JSON.stringify(
          notes.filter((note) => matches(note) && (title === undefined || note.title === title)),
          null,
          2,
        ) + EOL,
      )
      return
    }

    yield* Effect.acquireUseRelease(
      Effect.promise((signal) => Flock.acquire(file, { dir: path.join(global.state, "locks"), signal })),
      () =>
        Effect.gen(function* () {
          const notes = [...(yield* read)]
          const index = notes.findIndex((note) => matches(note) && note.title === title)
          const current = notes[index]
          if (text !== undefined && title !== undefined) {
            const note = { directory, title, text, shared: false }
            if (current) notes[index] = note
            else notes.push(note)
          } else {
            if (!current) return yield* Effect.fail(new Error("Project note not found"))
            if (input.forget) notes.splice(index, 1)
            else {
              const now = yield* Clock.currentTimeMillis
              notes[index] = {
                directory: current.directory,
                title: current.title,
                text: current.text,
                shared: input.share,
                expiresAt: days === undefined ? undefined : now + days * 86_400_000,
              }
            }
          }
          const data = JSON.stringify(notes, null, 2) + EOL
          if (Buffer.byteLength(data) > maxBytes) return yield* Effect.fail(new Error("Project notes exceed 32 KiB"))
          const temporary = file + ".tmp"
          yield* fs.writeFileString(temporary, data, { mode: 0o600 })
          yield* fs.rename(temporary, file)
        }),
      (lock) => Effect.promise(() => lock.release()),
    )
  }),
)
