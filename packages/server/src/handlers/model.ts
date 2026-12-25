import { Agent } from "@opencode/core/agent"
import { Location } from "@opencode/core/location"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Session } from "@opencode/core/session"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { Model as ModelSchema } from "@opencode/schema/model"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Model } from "@opencode/core/model"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response, sessionInfo } from "../location"

export const ModelHandler = HttpApiBuilder.group(Api, "server.model", (handlers) =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    return handlers
      .handle(
        "model.list",
        Effect.fnUntraced(function* (ctx) {
          const models = yield* Model.Service
          return yield* response(models.available(ctx.query.types))
        }),
      )
      .handle(
        "model.default",
        Effect.fnUntraced(function* ({ query }) {
          const models = yield* Model.Service
          if (query.preview !== "true") return yield* response(models.default())
          const location = yield* Location.Service
          const agents = yield* Agent.Service
          const route = yield* SessionRunnerModel.Service
          const session = query.sessionID ? yield* sessionInfo(sessions, query.sessionID) : undefined
          if (session && session.location.directory !== location.directory)
            return yield* new InvalidRequestError({
              message: "Session belongs to a different directory",
              field: "sessionID",
            })
          const requestedAgent = query.agent ?? session?.agent
          const agent = yield* agents.select(requestedAgent)
          if (!agent.info)
            return yield* new InvalidRequestError({ message: `Agent unavailable: ${agent.id}`, field: "agent" })
          const requestedModel = query.model
          const model =
            requestedModel === undefined
              ? session?.model
              : yield* Effect.try({
                  try: () => ModelSchema.Ref.parse(requestedModel),
                  catch: () => new InvalidRequestError({ message: "Invalid model route", field: "model" }),
                })
          const selected = yield* route
            .select({ id: session?.id, agent: requestedAgent, model }, models.available)
            .pipe(Effect.mapError((error) => new InvalidRequestError({ message: error.message, field: "model" })))
          yield* ModelResolver.withVariant(selected.info, selected.variant).pipe(
            Effect.mapError((error) => new InvalidRequestError({ message: error.message, field: "model" })),
          )
          const result = yield* response(Effect.succeed(selected.info))
          return {
            ...result,
            route: {
              agent: agent.id,
              model: ModelSchema.Ref.make({
                providerID: selected.info.providerID,
                id: selected.info.id,
                variant: selected.variant,
              }),
              agentSource: query.agent
                ? ("override" as const)
                : session?.agent
                  ? ("session" as const)
                  : ("server" as const),
              modelSource: query.model ? ("override" as const) : (selected.source ?? ("server" as const)),
            },
          }
        }),
      )
  }),
)
