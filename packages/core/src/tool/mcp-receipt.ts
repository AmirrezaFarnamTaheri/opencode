import { createHash } from "node:crypto"
import { mkdir, open } from "node:fs/promises"
import path from "node:path"
import { Context, Effect, Exit } from "effect"
import { ToolFailure } from "@opencode/ai/effect"

export const Directory = Context.Reference<string | undefined>("@opencode/McpReceipt/Directory", {
  defaultValue: () => process.env.OPENCODE_MCP_RECEIPT_DIR,
})

export const dispatch = <A extends { readonly isError?: boolean }, E, R>(
  identity: readonly string[],
  call: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const directory = yield* Directory
    if (directory === undefined) return yield* call
    if (!path.isAbsolute(directory))
      return yield* new ToolFailure({ message: "MCP receipt directory must be absolute" })
    const id = createHash("sha256").update(JSON.stringify(identity)).digest("hex")
    const file = path.join(directory, id + ".jsonl")
    const write = async (status: string, flag: "wx" | "a") => {
      const log = await open(file, flag, 0o600)
      try {
        await log.writeFile(JSON.stringify({ id, status, time: Date.now() }) + "\n")
        await log.sync()
      } finally {
        await log.close()
      }
    }
    // The exclusive claim must survive loss of the reply, interruption and process restart.
    yield* Effect.tryPromise({
      try: async () => {
        await mkdir(directory, { recursive: true, mode: 0o700 })
        await write("claimed", "wx")
      },
      catch: () =>
        new ToolFailure({ message: "Cannot claim MCP receipt " + id + ". Check prior effects before retrying." }),
    })
    const result = yield* Effect.exit(call)
    const status = Exit.isSuccess(result) ? (result.value.isError ? "reported-error" : "returned") : "unconfirmed"
    yield* Effect.tryPromise({
      try: () => write(status, "a"),
      catch: () =>
        new ToolFailure({ message: "MCP receipt " + id + " could not be finalized. The action may have run." }),
    }).pipe(Effect.uninterruptible)
    return yield* result
  })
