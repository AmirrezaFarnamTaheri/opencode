export * as ProjectNotes from "./project-notes.js"

import path from "path"
import { Notes, filename, maxBytes } from "@opencode/schema/project-notes"
import { Clock, Effect, Option, Schema } from "effect"
import { sameDirectory } from "@opencode/util/path"
import type { Environment } from "../environment/index.js"
import { Instructions } from "./index.js"

const SharedNote = Schema.Struct({ title: Schema.String, text: Schema.String })
const decode = Schema.decodeUnknownOption(Notes)
const decoder = new TextDecoder()

export function make(environment: Environment.Interface, config: string, directory: string): Instructions.List {
  if (!environment.local) return Instructions.empty
  const file = path.join(config, filename)
  const render = (notes: ReadonlyArray<typeof SharedNote.Type>) =>
    [
      `User-shared project notes from ${file} for ${directory}:`,
      ...notes.map((note) => `- ${note.title}: ${note.text}`),
    ].join("\n")
  // Reuse the filtered list until the file changes, a note expires or the clock moves back.
  let cache: { raw: string; from: number; until: number; shared: Array<typeof SharedNote.Type> } | undefined
  return Instructions.make({
    key: Instructions.Key.make("core/project-notes"),
    codec: Schema.toCodecJson(Schema.Array(SharedNote)),
    read: Effect.gen(function* () {
      const result = yield* environment.files.read(file, { offset: 0, length: maxBytes + 1 }).pipe(Effect.option)
      if (Option.isNone(result)) return Instructions.removed
      const { info, bytes } = result.value
      if (info.size > maxBytes || bytes.byteLength > maxBytes) return Instructions.removed
      const raw = decoder.decode(bytes)
      const now = yield* Clock.currentTimeMillis
      if (cache && cache.raw === raw && now >= cache.from && now < cache.until)
        return cache.shared.length ? cache.shared : Instructions.removed
      const notes = decode(raw)
      if (Option.isNone(notes)) return Instructions.removed
      const shared: Array<typeof SharedNote.Type> = []
      let until = Infinity
      const seen = new Set<string>()
      for (const note of notes.value) {
        if (!note.shared || !sameDirectory(note.directory, directory)) continue
        if (note.expiresAt !== undefined) {
          if (note.expiresAt <= now) continue
          until = Math.min(until, note.expiresAt)
        }
        const key = JSON.stringify([note.title, note.text])
        if (seen.has(key)) continue
        seen.add(key)
        shared.push({ title: note.title, text: note.text })
      }
      cache = { raw, from: now, until, shared }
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
