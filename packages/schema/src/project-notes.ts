import { Schema } from "effect"
import { optional } from "./schema.js"

export const Note = Schema.Struct({
  directory: Schema.String,
  title: Schema.NonEmptyString,
  text: Schema.NonEmptyString,
  shared: Schema.Boolean,
  expiresAt: optional(Schema.Int),
})
export const Notes = Schema.fromJsonString(Schema.Array(Note))
export const filename = "project-notes.json"
export const maxBytes = 32 * 1024
