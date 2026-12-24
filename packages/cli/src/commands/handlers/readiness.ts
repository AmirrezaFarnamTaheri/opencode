import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Effect, Option } from "effect"
import { resolve } from "node:path"
import { EOL } from "node:os"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServerConnection } from "../../services/server-connection"
import { errorMessage } from "../../util/error"

export default Runtime.handler(Commands.commands.readiness, (input) =>
  Effect.gen(function* () {
    const server = yield* ServerConnection.resolve()
    const client = OpenCode.make({ baseUrl: server.endpoint.url, headers: Service.headers(server.endpoint) })
    const result = yield* Effect.tryPromise({
      try: async (signal) => {
        const location = { directory: resolve(Option.getOrElse(input.directory, () => process.cwd())) }
        const automation = client.experimental.automation
        const rows = (await automation.list(location, { signal })).filter((row) => row.directory === location.directory)
        const id = Option.getOrUndefined(input.runRoutine)
        if (id !== undefined) {
          const row = rows.find((row) => row.id === id)
          if (!row || row.status !== "active" || row.running)
            throw new Error("Choose an active, idle routine in this directory")
          const run = await automation.run({ automationID: id }, { signal })
          return {
            id: input.sanitize ? undefined : run.id,
            runCount: run.runCount,
            lastOutcome: run.lastOutcome,
            running: run.running,
          }
        }
        const [servers, skills] = await Promise.all([
          client.mcp.list({ location }, { signal }),
          client.skill.list({ location }, { signal }),
        ])
        const now = Date.now()
        return {
          servers: servers.data.map((row) => ({
            name: input.sanitize ? undefined : row.name,
            status: row.status.status,
          })),
          skillCount: skills.data.length,
          skills: input.sanitize
            ? undefined
            : skills.data.map((row) => ({
                name: row.name,
                autoinvoke: row.autoinvoke,
              })),
          routines: rows.map((row) => ({
            id: input.sanitize ? undefined : row.id,
            name: input.sanitize ? undefined : row.name,
            status: row.status,
            running: !!row.running,
            trigger: row.trigger.type,
            action: row.action.type,
            lastOutcome: row.lastOutcome,
            lastRunAt: row.lastRunAt,
            runCount: row.runCount,
            nextDueAt: row.nextDueAt,
            overdueMs:
              row.status === "active" && !row.running && row.nextDueAt !== undefined
                ? Math.max(0, now - row.nextDueAt)
                : 0,
          })),
        }
      },
      catch: (cause) => cause,
    })
    process.stdout.write(JSON.stringify(result, null, 2) + EOL)
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write((input.sanitize ? "Readiness request failed" : errorMessage(error)) + EOL)
        process.exitCode = 1
      }),
    ),
  ),
)
