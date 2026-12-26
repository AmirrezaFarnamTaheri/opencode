import type { LanguageModelV3, LanguageModelV3CallOptions, LanguageModelV3StreamPart } from "@ai-sdk/provider"
import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option } from "effect"
import path from "node:path"
import { Credential } from "../../../credential.js"
import { Environment } from "../../../environment/index.js"
import { Integration } from "../../../integration.js"
import { Model } from "../../../model.js"
import { Provider } from "../../../provider.js"
import { which } from "../../../util/which.js"
import type { PluginInternal } from "../../internal.js"
import { ProviderRefresh } from "../refresh.js"
import { discover, login, session } from "./runtime.js"

const id = Provider.ID.make("antigravity-acp")
const integrationID = Integration.ID.make(id)
const pkg = "@opencode/antigravity-acp"
const methodID = Integration.MethodID.make("agy")

export function families(ids: string[]) {
  const groups = new Map<string, string[]>()
  for (const entry of ids) {
    const base = entry.replace(/-(minimal|low|medium|high|xhigh|max|ultra)$/, "")
    const group = groups.get(base) ?? []
    if (!group.includes(entry)) group.push(entry)
    groups.set(base, group)
  }
  return groups
}

export class AntigravityModel implements LanguageModelV3 {
  readonly specificationVersion = "v3"
  readonly provider = id
  readonly supportedUrls = {}
  constructor(
    readonly modelId: string,
    readonly binary: string,
    readonly account: string,
    readonly cwd: string,
  ) {}
  async doGenerate(): Promise<never> {
    throw new Error("Antigravity requires streaming")
  }
  async doStream(options: LanguageModelV3CallOptions) {
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(600000),
      ...(options.abortSignal ? [options.abortSignal] : []),
    ])
    const prompt = options.prompt
      .map((message) => {
        const content =
          typeof message.content === "string"
            ? message.content
            : message.content
                .map((part) => {
                  if (part.type === "text") return part.text
                  if (part.type === "reasoning") return ""
                  if (part.type === "file") throw new Error("Antigravity ACP currently accepts text only")
                  return JSON.stringify(part)
                })
                .join("\n")
        return message.role + ": " + content
      })
      .join("\n\n")
    const stream = new ReadableStream<LanguageModelV3StreamPart>({
      start: (out) => {
        let started = false
        const emit = (delta: string) => {
          if (!delta || signal.aborted) return
          if (!started) out.enqueue({ type: "text-start", id: "answer" })
          started = true
          out.enqueue({ type: "text-delta", id: "answer", delta })
        }
        void session(this.binary, this.account, this.cwd, signal, { model: this.modelId, prompt, emit })
          .then(() => {
            if (!started) throw new Error("Antigravity returned no text")
            out.enqueue({ type: "text-end", id: "answer" })
            out.enqueue({
              type: "finish",
              finishReason: { unified: "stop", raw: "end_turn" },
              usage: {
                inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: undefined, text: undefined, reasoning: undefined },
              },
            })
            out.close()
          })
          .catch((error) => out.error(error))
      },
      cancel: () => controller.abort(),
    })
    return { stream }
  }
}

export const make = (
  runtime = {
    which: () =>
      which(
        "agy",
        undefined,
        process.platform === "win32" && process.env.LOCALAPPDATA
          ? path.join(process.env.LOCALAPPDATA, "agy", "bin")
          : undefined,
      ),
    login,
    discover,
  },
) =>
  define({
    id: "opencode.provider.antigravity-acp",
    effect: Effect.fn(function* (ctx) {
      const environment = yield* Effect.serviceOption(Environment.Service)
      if (Option.isSome(environment) && !environment.value.local) return
      const binary = runtime.which()
      if (!binary) return
      const integrations = yield* Integration.Service
      yield* integrations.transform((editor) => {
        editor.update(integrationID, (item) => {
          item.name = "Google · Antigravity"
        })
        editor.method.update({
          integrationID,
          method: { type: "oauth", id: methodID, label: "Sign in with Google (Antigravity)" },
          label: (value) => (typeof value.metadata?.label === "string" ? value.metadata.label : undefined),
          authorize: () =>
            Effect.gen(function* () {
              const attempt = yield* Effect.acquireRelease(
                Effect.tryPromise({ try: (signal) => runtime.login(binary, signal), catch: (cause) => cause }),
                (resource) => Effect.sync(resource.close),
              )
              return {
                mode: "code" as const,
                url: attempt.url,
                instructions: "Open Google sign-in, then paste the code displayed by Antigravity into this field.",
                callback: (code: string) =>
                  Effect.tryPromise({
                    try: async (signal) => {
                      const ref = await attempt.complete(code, signal)
                      // agy owns the Google credentials. OpenCode only stores the local account reference.
                      return Credential.OAuth.make({
                        type: "oauth",
                        methodID,
                        access: ref.key,
                        refresh: "",
                        expires: Number.MAX_SAFE_INTEGER,
                        metadata: { label: ref.label },
                      })
                    },
                    catch: (cause) => cause,
                  }),
              }
            }),
        })
      })
      let ids: string[] = []
      const refresh = Effect.gen(function* () {
        const active = yield* integrations.connection.active(integrationID)
        const value = active
          ? yield* integrations.connection.resolve(active).pipe(Effect.orElseSucceed(() => undefined))
          : undefined
        const reference =
          value?.type === "key"
            ? value.key
            : value?.type === "oauth" && value.methodID === methodID
              ? value.access
              : undefined
        const next = reference
          ? yield* Effect.tryPromise((signal) => runtime.discover(binary, reference, signal)).pipe(
              Effect.orElseSucceed(() => []),
            )
          : []
        const latest = yield* integrations.connection.active(integrationID)
        if ((active?.type === "credential" ? active.id : null) !== (latest?.type === "credential" ? latest.id : null))
          return
        ids = next
        yield* ctx.provider.reload()
      })
      yield* ctx.provider.transform((editor) => {
        editor.add({
          info: { id, integrationID, name: "Google · Antigravity", activation: "auto", package: Provider.aisdk(pkg) },
          models: Array.from(families(ids), ([base, choices]) => ({
            ...Model.Info.default(id, Model.ID.make(base)),
            name: base.replace(/^gemini-/, "Gemini ").replaceAll("-", " "),
            settings: { agyModel: choices.includes(base) ? base : choices[0] },
            capabilities: { tools: false, input: ["text"], output: ["text"] },
            variants: choices
              .filter((m) => m !== base)
              .map((m) => ({ id: Model.VariantID.make(m.slice(base.length + 1)), settings: { agyModel: m } })),
            cost: [],
          })),
        })
      })
      yield* ctx.aisdk.hook(
        "sdk",
        (event) =>
          Effect.sync(() => {
            if (event.package !== pkg) return
            const key = event.options.apiKey
            const route = event.options.agyModel
            event.sdk = {
              languageModel: (modelID: string) => {
                if (typeof key !== "string" || !key.startsWith("agy-local-"))
                  throw new Error("Connect an Antigravity account first")
                return new AntigravityModel(
                  typeof route === "string" ? route : modelID,
                  binary,
                  key,
                  ctx.location.directory,
                )
              },
            }
          }),
        { providerID: id },
      )
      yield* ProviderRefresh.onSwitch(integrationID, refresh)
      yield* refresh.pipe(Effect.forkScoped)
    }),
  } satisfies PluginInternal.InternalPlugin)

export const AntigravityPlugin = make()
