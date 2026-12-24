import { EOL } from "node:os"
import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { createClient, loadIntegrations, location, request } from "./shared"
import { errorMessage } from "../../../util/error"

export default Runtime.handler(Commands.commands.auth.commands.list, (input) =>
  list(input).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL)
        process.exitCode = 1
      }),
    ),
  ),
)

const list = Effect.fn("cli.auth.list")(function* (input) {
  const client = yield* createClient()
  const all = yield* loadIntegrations(client)
  if (input.health || input.sanitize) {
    const limits = yield* request((signal) => client.experimental.usage.limits({ location }, { signal })).pipe(
      Effect.timeout("5 seconds"),
      Effect.option,
    )
    const usage = Option.getOrUndefined(limits)?.data
    const accounts = all
      .filter((integration) => integration.connections.length || integration.experimental?.status)
      .map((integration) => ({
        id: input.sanitize ? undefined : integration.id,
        pool: input.sanitize ? undefined : integration.metadata?.accountPool,
        status: integration.experimental?.status?.status ?? integration.connections[0]?.status?.status ?? "configured",
        connections: integration.connections.map((connection, index) => ({
          selected: index === 0,
          savedDefault: index === 0,
          method: connection.type === "credential" ? connection.method : "env",
          status: connection.status?.status ?? "configured",
          ...(!input.sanitize && connection.type === "credential"
            ? { id: connection.id, label: connection.label }
            : {}),
        })),
      }))
    const workspace = {
      status: Option.isNone(limits) ? "unavailable" : usage ? "reported" : "unreported",
      name: input.sanitize ? undefined : usage?.workspace.name,
      windows: usage?.go,
      budgets: usage?.budgets.map((budget) => ({
        scope: budget.scope,
        per: budget.per,
        limit: budget.limit,
        spent: budget.spent,
        remaining: Math.max(0, budget.limit - budget.spent),
        resetsAt: budget.resetsAt,
      })),
    }
    process.stdout.write(JSON.stringify({ accounts, workspace }, null, 2) + EOL)
    return
  }
  const integrations = all.filter((integration) => integration.connections.length > 0)
  if (input.format === "json") {
    process.stdout.write(
      JSON.stringify(
        integrations.map((integration) => ({
          id: integration.id,
          name: integration.name,
          connections: integration.connections,
        })),
        null,
        2,
      ) + EOL,
    )
    return
  }
  const rows = integrations.flatMap((integration) =>
    integration.connections.map((connection) => ({
      integration: integration.name,
      source: connection.type === "credential" ? connection.label : connection.name,
      type: connection.type === "credential" ? "stored" : "environment",
    })),
  )
  if (rows.length === 0) {
    process.stdout.write("No authenticated integrations" + EOL)
    return
  }
  const width = Math.max(...rows.map((row) => row.integration.length)) + 2
  process.stdout.write(
    rows.map((row) => row.integration.padEnd(width) + row.source.padEnd(28) + row.type).join(EOL) + EOL,
  )
})
