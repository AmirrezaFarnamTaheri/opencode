export * as GlobTool from "./glob.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import path from "path"
import { toolFailure } from "../runtime.js"
import { ToolSearch } from "../search.js"
import { FileSystem } from "../../filesystem.js"
import { Location } from "../../location.js"
import { FileAccess } from "../../file-access.js"
import { Ripgrep } from "../../ripgrep.js"
import { ToolOutput } from "../../tool-output.js"
import { Config } from "../../config.js"
import { RelativePath } from "../../schema.js"
import { Permission } from "../../permission.js"

export const name = "glob"

export const Input = Schema.Struct({
  pattern: FileSystem.GlobInput.fields.pattern.annotate({ description: "Glob pattern to match files against" }),
  path: Schema.optionalKey(RelativePath).annotate({
    description: "Directory to search. Defaults to the current working directory.",
  }),
  hidden: FileSystem.GlobInput.fields.hidden.annotate({
    description: "Include hidden files and directories (default: false).",
  }),
  relative: Schema.optionalKey(Schema.Boolean).annotate({ description: "Return compact workspace-relative paths." }),
  limit: FileSystem.GlobInput.fields.limit.annotate({
    description: `Maximum number of matching files to return (default: ${FileSystem.DEFAULT_SEARCH_LIMIT})`,
  }),
})

export const Output = Schema.Array(FileSystem.Entry)
type EncodedOutput = typeof Output.Encoded

/** Format raw search results into the concise line-oriented output models expect. */
export function render(entries: EncodedOutput, truncated = false, maxBytes = ToolOutput.MAX_BYTES, directory?: string) {
  const paths: string[] = []
  const notice = (count: number) =>
    `(Results are truncated: showing first ${count} results. Consider using a more specific path or pattern.)`
  let bytes = 0
  for (const entry of entries) {
    const value = directory ? path.resolve(directory, entry.path) : entry.path
    const next = bytes + Buffer.byteLength(value) + (paths.length ? 1 : 0)
    if (next > maxBytes) {
      truncated = true
      break
    }
    bytes = next
    paths.push(value)
  }
  if (truncated) {
    while (paths.length && bytes + 2 + Buffer.byteLength(notice(paths.length)) > maxBytes) {
      bytes -= Buffer.byteLength(paths.pop()!) + (paths.length ? 1 : 0)
    }
    const message = notice(paths.length)
    return { content: paths.length ? paths.join("\n") + "\n\n" + message : message.slice(0, maxBytes), truncated }
  }
  return { content: paths.length ? paths.join("\n") : "No files found".slice(0, maxBytes), truncated }
}
export const toModelContent = (entries: EncodedOutput, truncated = false) => render(entries, truncated).content

/** Glob leaf that defaults its filesystem root to the active Location. */
export const Plugin = {
  id: "opencode.tool.glob",
  effect: Effect.fn("GlobTool.Plugin")(function* (ctx: Context) {
    const config = yield* Config.Service
    const ripgrep = yield* Ripgrep.Service
    const location = yield* Location.Service
    const access = yield* FileAccess.Service
    const permission = yield* Permission.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description: 'Search file paths using a glob pattern (examples: "**/*.ts", "src/**/*.tsx").',
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const searchPath = input.path ?? "."
              const target = yield* access.resolve({ path: searchPath, kind: "directory" })
              yield* ToolSearch.available(target.environment)
              yield* access.authorizeExternal([target], context)
              yield* permission.assert({
                action: name,
                resources: [input.pattern],
                save: ["*"],
                metadata: {
                  root: searchPath,
                  path: input.path,
                  hidden: input.hidden,
                  limit: input.limit,
                },
                ...Permission.invocation(context),
              })
              const type = yield* ToolSearch.pathType(target.environment.files, target.absolute, searchPath)
              if (type !== "directory")
                return yield* Effect.fail(new ToolFailure({ message: `Search path is not a directory: ${searchPath}` }))
              const root = target.absolute
              const result = yield* ToolSearch.bounded(input.limit ?? FileSystem.DEFAULT_SEARCH_LIMIT, (limit) =>
                ripgrep.glob({
                  environment: target.environment,
                  cwd: root,
                  pattern: input.pattern,
                  hidden: input.hidden,
                  limit,
                }),
              )
              return {
                maxBytes: Config.latest(yield* config.entries(), "tool_output")?.max_bytes,
                entries: result.items.map((entry) =>
                  FileSystem.Entry.make({
                    ...entry,
                    path: RelativePath.make(path.relative(location.directory, path.resolve(root, entry.path))),
                  }),
                ),
                truncated: result.truncated,
              }
            }).pipe(
              Effect.map((result) => {
                const rendered = render(
                  result.entries,
                  result.truncated,
                  result.maxBytes,
                  input.relative ? undefined : location.directory,
                )
                return {
                  output: result.entries,
                  content: rendered.content,
                  metadata: { count: result.entries.length, truncated: rendered.truncated },
                }
              }),
              Effect.mapError((error) =>
                error instanceof Ripgrep.InvalidGlobError
                  ? new ToolFailure({ message: `Invalid glob in pattern ${error.message}` })
                  : toolFailure(`Unable to find files matching ${input.pattern}`)(error),
              ),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
