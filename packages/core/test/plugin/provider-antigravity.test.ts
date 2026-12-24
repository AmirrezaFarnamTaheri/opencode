import { Integration } from "@opencode/core/integration"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { families, make } from "@opencode/core/plugin/provider/antigravity/index"
import { selection } from "@opencode/core/plugin/provider/antigravity/runtime"
import { expect, test } from "bun:test"
import { Effect, Schedule } from "effect"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)
const integrationID = Integration.ID.make("antigravity-acp")
test("selects only discovered effort routes with ACP v1 or legacy sessions", () => {
  const catalog = selection({
    sessionId: "s",
    configOptions: [
      { id: "route", category: "model", options: [{ value: "test-high" }, { value: "test-low", disabled: true }] },
    ],
  })
  expect(catalog.ids).toEqual(["test-high"])
  expect(catalog.select("test-high")).toEqual({
    method: "session/set_config_option",
    params: { sessionId: "s", configId: "route", value: "test-high" },
  })
  expect(() => catalog.select("test-low")).toThrow()
  expect(
    selection({ sessionId: "b", models: { availableModels: [{ modelId: "legacy" }] } }).select("legacy").method,
  ).toBe("session/set_model")
  expect(families(["test-high", "test-low", "test-high"]).get("test")).toEqual(["test-high", "test-low"])
})
it.live("uses the native Google account lifecycle and refreshes the picker after switching", () =>
  Effect.gen(function* () {
    const integrations = yield* Integration.Service
    const host = yield* PluginHost.make(yield* Plugin.Service, "test")
    let started = 0
    const plugin = make({
      which: () => "agy",
      login: async () => {
        const second = started++ > 0
        return {
          url: "https://accounts.google.com/test",
          close: () => {},
          complete: async (code) => {
            if (code !== "fixture-code") throw new Error("Wrong code")
            return { key: second ? "agy-local-second" : "agy-local-primary", label: second ? "Second" : "First" }
          },
        }
      },
      discover: async (_, key) => (key === "agy-local-primary" ? ["neon-high", "neon-low"] : ["helium"]),
    })
    yield* plugin.effect(host)
    const models = yield* Model.Service
    for (const name of ["neon", "helium"]) {
      const attempt = yield* integrations.oauth.connect({ integrationID, methodID: Integration.MethodID.make("agy") })
      expect(attempt.mode).toBe("code")
      const withoutCode = yield* integrations.oauth
        .complete({ integrationID, attemptID: attempt.attemptID })
        .pipe(Effect.flip)
      expect(withoutCode).toBeInstanceOf(Integration.CodeRequiredError)
      yield* integrations.oauth.complete({ integrationID, attemptID: attempt.attemptID, code: "fixture-code" })
      const model = yield* models
        .get(Provider.ID.make(integrationID), Model.ID.make(name))
        .pipe(Effect.repeat({ until: Boolean, schedule: Schedule.spaced("5 millis"), times: 100 }))
      expect(model?.id).toBe(Model.ID.make(name))
      if (!model) throw new Error("Missing model")
      const resolver = yield* ModelResolver.Service
      const resolved = yield* resolver.resolveModel(model, model.variants.at(-1)?.id)
      expect(resolved.credentialID).toBeDefined()
      if (name === "neon")
        expect(model?.variants.map((x) => x.id)).toEqual(["high", "low"].map((id) => Model.VariantID.make(id)))
    }
    const accounts = (yield* integrations.get(integrationID))?.connections.filter((c) => c.type === "credential")
    if (!accounts || accounts.length !== 2) throw new Error("Missing registered accounts")
    const [second, first] = accounts
    expect(accounts.map((account) => account.label)).toEqual(["Second", "First"])
    yield* integrations.connection.activate(first.id)
    const neon = yield* models
      .get(Provider.ID.make(integrationID), Model.ID.make("neon"))
      .pipe(Effect.repeat({ until: Boolean, schedule: Schedule.spaced("5 millis"), times: 100 }))
    if (!neon) throw new Error("Previous account catalog was not restored")
    const resolver = yield* ModelResolver.Service
    expect((yield* resolver.resolveModel(neon)).credentialID).toBe(first.id)
    yield* integrations.connection.remove(first.id)
    const helium = yield* models
      .get(Provider.ID.make(integrationID), Model.ID.make("helium"))
      .pipe(Effect.repeat({ until: Boolean, schedule: Schedule.spaced("5 millis"), times: 100 }))
    if (!helium) throw new Error("Remaining account catalog was not restored")
    expect((yield* resolver.resolveModel(helium)).credentialID).toBe(second.id)
    expect((yield* integrations.get(integrationID))?.connections).toHaveLength(1)
  }).pipe(Effect.provide(ModelResolver.layer)),
)
