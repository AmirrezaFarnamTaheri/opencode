import * as Routing from "@opencode/util/account-routing"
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
  if (Option.isSome(input.routing)) {
    const raw = input.routing.value
    yield* Effect.tryPromise(async () => {
      const { provider, strategy, off, expected } = JSON.parse(raw)
      const found = all.find((i) => i.id === provider)
      if (
        !found ||
        provider === "github-copilot" ||
        !found.connections.some((c) => c.type === "credential") ||
        !off.every((id: string) => found.connections.some((c) => c.type === "credential" && c.id === id))
      )
        throw Error("Invalid account selection")
      await Routing.update("provider:" + provider, strategy, off, expected)
    })
    return
  }
  if (input.health || input.sanitize) {
    const policies = yield* Effect.tryPromise(async () =>
      Object.fromEntries(
        await Promise.all(
          all
            .filter((i) => !input.sanitize && i.connections.length)
            .map(async (i) => [i.id, await Routing.policy("provider:" + i.id)] as const),
        ),
      ),
    )
    const limits = yield* request((signal) => client.experimental.usage.limits({ location }, { signal })).pipe(
      Effect.timeout("5 seconds"),
      Effect.option,
    )
    const usage = Option.getOrUndefined(limits)?.data
    const accounts = all
      .filter((integration) => integration.connections.length || integration.experimental?.status)
      .map((integration) => ({
        id: input.sanitize ? undefined : integration.id,
        routing: input.sanitize ? undefined : policies[integration.id],
        usage: input.sanitize ? undefined : integration.metadata?.accountUsage,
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
