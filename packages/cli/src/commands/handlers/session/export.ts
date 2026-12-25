import { receipt } from "./receipt"
import { autocomplete, cancel, intro, isCancel, log, outro } from "@clack/prompts"
import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Effect, Option } from "effect"
import { EOL } from "node:os"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServerConnection } from "../../../services/server-connection"
import { errorMessage } from "../../../util/error"

export default Runtime.handler(
  Commands.commands.session.commands.export,
  Effect.fn("cli.session.export")((input) =>
    Effect.gen(function* () {
      const requested = Option.getOrUndefined(input.session)
      if (!requested && !process.stdin.isTTY) {
        yield* Effect.fail(new Error("Pass a session ID when running without an interactive terminal"))
      }
      const server = yield* ServerConnection.resolve()
      const client = OpenCode.make({
        baseUrl: server.endpoint.url,
        headers: Service.headers(server.endpoint),
      })
      const sessionID = requested
        ? requested
        : yield* Effect.gen(function* () {
            intro("Export session", { output: process.stderr })
            const location = yield* Effect.tryPromise({
              try: () => client.location.get({ location: { directory: process.cwd() } }),
              catch: (cause) => cause,
            })
            const page = yield* Effect.tryPromise({
              try: () =>
                client.session.list({
                  directory: location.directory,
                  parentID: null,
                  order: "desc",
                  limit: 50,
                }),
              catch: (cause) => cause,
            })
            if (page.data.length === 0) {
              log.error("No sessions found", { output: process.stderr })
              outro("Done", { output: process.stderr })
              return undefined
            }
            const selected = yield* Effect.tryPromise({
              try: () =>
                autocomplete({
                  message: "Select session to export",
                  maxItems: 10,
                  options: page.data.map((session) => ({
                    label: session.title,
                    value: session.id,
                    hint: `${new Date(session.time.updated).toLocaleString()} - ${session.id.slice(-8)}`,
                  })),
                  output: process.stderr,
                }),
              catch: (cause) => cause,
            })
            if (isCancel(selected)) {
              cancel("Cancelled", { output: process.stderr })
              process.exitCode = 130
              return undefined
            }
            outro("Exporting session...", { output: process.stderr })
            return selected
          })
      if (!sessionID) return
      const baselineID = Option.getOrUndefined(input.compare)
      const required = Option.getOrUndefined(input.requireTool)
      const verify = (data: Parameters<typeof receipt>[0]) => {
        if (required === undefined) return
        const call = receipt(data, false).tools.calls?.findLast((item) => item.name === required)
        if (call?.status === "completed") return
        process.stderr.write("Required tool has no completed final call." + EOL)
        process.exitCode = 1
      }
      const exportData = (sessionID: string) =>
        Effect.tryPromise({
          try: async (signal) => {
            const data = await client.experimental.session.export({ sessionID, sanitize: input.sanitize }, { signal })
            if (!input.receipt && required === undefined && baselineID === undefined) return data
            const messages: (typeof data.messages)[number][] = []
            const seen = new Set<string>()
            let cursor: string | undefined
            do {
              const page = await client.message.list(
                { sessionID, ...(cursor ? { cursor } : { order: "asc" as const }), limit: 200 },
                { signal },
              )
              messages.push(...page.data)
              cursor = page.cursor.next ?? undefined
              if (cursor && seen.has(cursor)) throw new Error("Repeated history cursor")
              if (cursor) seen.add(cursor)
            } while (cursor)
            return { ...data, messages }
          },
          catch: (cause) => cause,
        })
      if (baselineID !== undefined) {
        const [baselineData, currentData] = yield* Effect.all([exportData(baselineID), exportData(sessionID)], {
          concurrency: 2,
        })
        verify(currentData)
        const baseline = receipt(baselineData, input.sanitize)
        const current = receipt(currentData, input.sanitize)
        const before = new Map(baseline.tools.byTool?.map((row) => [row.name, row]))
        const after = new Map(current.tools.byTool?.map((row) => [row.name, row]))
        const delta = {
          byTool: input.sanitize
            ? undefined
            : Array.from(new Set([...before.keys(), ...after.keys()]), (name) => ({
                name,
                cumulativeMs: (after.get(name)?.cumulativeMs ?? 0) - (before.get(name)?.cumulativeMs ?? 0),
                failed: (after.get(name)?.failed ?? 0) - (before.get(name)?.failed ?? 0),
              })).sort((a, b) => b.cumulativeMs - a.cumulativeMs),
          cost: current.cost - baseline.cost,
          steps: current.steps - baseline.steps,
          failedSteps: current.failedSteps - baseline.failedSteps,
          cumulativeMs: current.tools.cumulativeMs - baseline.tools.cumulativeMs,
          busyMs: current.tools.busyMs - baseline.tools.busyMs,
          changedFileCount: current.changedFileCount - baseline.changedFileCount,
        }
        process.stdout.write(JSON.stringify({ baseline, current, delta }, null, 2) + EOL)
        return
      }
      const data = yield* exportData(sessionID)
      verify(data)
      process.stdout.write(
        JSON.stringify(input.receipt || required !== undefined ? receipt(data, input.sanitize) : data, null, 2) + EOL,
      )
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          process.stderr.write((input.sanitize ? "Session export failed" : errorMessage(error)) + EOL)
          process.exitCode = 1
        }),
      ),
    ),
  ),
)
