export * as ProjectNotes from "./project-notes.js"

import path from "path"
import { Clock, Effect, Option, Schema } from "effect"
import { sameDirectory } from "@opencode/util/path"
import type { Environment } from "../environment/index.js"
import { Instructions } from "./index.js"

const Note = Schema.Struct({
  directory: Schema.String,
  title: Schema.NonEmptyString,
  text: Schema.NonEmptyString,
  shared: Schema.Boolean,
  expiresAt: Schema.optional(Schema.Int),
})
const SharedNote = Schema.Struct({ title: Schema.String, text: Schema.String })
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Note)))
const limit = 32 * 1024
const decoder = new TextDecoder()

export function make(environment: Environment.Interface, config: string, directory: string): Instructions.List {
  if (!environment.local) return Instructions.empty
  const file = path.join(config, "project-notes.json")
  const render = (notes: ReadonlyArray<typeof SharedNote.Type>) =>
    [
      `User-shared project notes from ${file} for ${directory}:`,
      ...notes.map((note) => `- ${note.title}: ${note.text}`),
    ].join("\n")
  return Instructions.make({
    key: Instructions.Key.make("core/project-notes"),
    codec: Schema.toCodecJson(Schema.Array(SharedNote)),
    read: Effect.gen(function* () {
      const result = yield* environment.files.read(file, { offset: 0, length: limit + 1 }).pipe(Effect.option)
      if (Option.isNone(result)) return Instructions.removed
      const { info, bytes } = result.value
      if (info.size > limit || bytes.byteLength > limit) return Instructions.removed
      const notes = decode(decoder.decode(bytes))
      if (Option.isNone(notes)) return Instructions.removed
      const now = yield* Clock.currentTimeMillis
      const shared = notes.value
        .filter(
          (note) =>
            note.shared &&
            sameDirectory(note.directory, directory) &&
            (note.expiresAt === undefined || note.expiresAt > now),
        )
        .map(({ title, text }) => ({ title, text }))
      return shared.length ? shared : Instructions.removed
    }),
    render: {
      initial: render,
      changed: (_previous, current) =>
        `Replace the previously shared project notes with this list.\n${render(current)}`,
      removed: () => "The previously shared project notes no longer apply.",
    },
  })
}
