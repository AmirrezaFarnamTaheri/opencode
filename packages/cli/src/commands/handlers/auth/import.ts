import { EOL } from "node:os"
import { isConflictError, type CredentialCreateInput } from "@opencode/client"
import { CredentialLegacy } from "@opencode/schema/credential-legacy"
import { Effect, Option, Schema } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { createClient, request, loadIntegrations, resolveIntegration } from "./shared"
import { errorMessage } from "../../../util/error"
import { readStdin } from "../../../util/io"

export default Runtime.handler(
  Commands.commands.auth.commands.import,
  Effect.fn("cli.auth.import")(
    function* (input) {
      const file = Option.getOrUndefined(input.file)
      if (!file && process.stdin.isTTY)
        return yield* Effect.fail(new Error("Pipe auth export output into stdin or pass a file to import"))
      const text = yield* request(() => (file ? Bun.file(file).text() : readStdin()))
      const target = Option.getOrUndefined(input.keysFor)
      if (target !== undefined) {
        const keys = [
          ...new Set(
            text
              .split(/[,\r\n]/)
              .map((value) => value.trim())
              .filter(Boolean),
          ),
        ]
        if (!keys.length || keys.some((key) => /\s/.test(key)))
          return yield* Effect.fail(new Error("Expected comma or newline separated keys without spaces"))
        const client = yield* createClient()
        const integration = yield* resolveIntegration(yield* loadIntegrations(client), target)
        if (!integration.methods.some((method) => method.type === "key" && !method.form))
          return yield* Effect.fail(new Error("This integration requires interactive setup. Use auth login."))
        const existing = (yield* request((signal) => client.credential.list({ signal }))).filter(
          (entry) => entry.integrationID === integration.id,
        )
        const seen = new Set(existing.flatMap((entry) => (entry.value.type === "key" ? [entry.value.key] : [])))
        const labels = new Set(existing.map((entry) => entry.label.toLowerCase()))
        let imported = 0
        let n = 1
        for (const key of keys) {
          if (seen.has(key)) continue
          while (labels.has("key " + n)) n++
          const label = "Key " + n++
          yield* request((signal) =>
            client.credential.create(
              {
                integrationID: integration.id,
                label,
                value: { type: "key", key },
                activate: existing.length === 0 && imported === 0,
              },
              { signal },
            ),
          ).pipe(
            Effect.mapError(
              () => new Error("Key import stopped after " + imported + " additions. Retry to skip stored keys."),
            ),
          )
          imported++
        }
        process.stderr.write(
          "Imported " + imported + " keys, skipped " + (keys.length - imported) + " stored keys" + EOL,
        )
        return
      }
      const credentials = yield* Schema.decodeUnknownEffect(
        Schema.fromJsonString(Schema.Array(CredentialLegacy.Entry)),
      )(text)
      const client = yield* createClient()
      const existing = yield* request((signal) => client.credential.list({ signal }))
      const ids = new Set(existing.map((credential) => credential.id))
      const integrations = new Set(existing.map((credential) => credential.integrationID))
      const results = yield* Effect.forEach(credentials, (credential) => {
        if (ids.has(credential.id)) return Effect.succeed(false)
        return request((signal) =>
          client.credential.create(
            {
              id: credential.id,
              integrationID: credential.integrationID,
              label: credential.label,
              // Stored metadata is JSON, but the credential schema types it as unknown while the generated client expects JSON.
              value: credential.value as CredentialCreateInput["value"],
              // Keep the destination's current selections; only integrations new to it adopt the exported selection.
              activate: credential.active && !integrations.has(credential.integrationID),
            },
            { signal },
          ),
        ).pipe(
          Effect.as(true),
          Effect.catchIf(isConflictError, () => Effect.succeed(false)),
        )
      })
      const imported = results.filter(Boolean).length
      process.stderr.write(
        `Imported ${imported} ${imported === 1 ? "credential" : "credentials"}` +
          (results.length > imported ? `, skipped ${results.length - imported} already present` : "") +
          EOL,
      )
    },
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL)
        process.exitCode = 1
      }),
    ),
  ),
)
