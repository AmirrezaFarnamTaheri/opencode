import { Agent } from "@opencode/schema/agent"
import { Session } from "@opencode/schema/session"
import { Model } from "@opencode/schema/model"
import { Location } from "@opencode/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError, ServiceUnavailableError, SessionNotFoundError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const ListQuery = Schema.Struct({
  ...LocationQuery.fields,
  types: Schema.optional(Schema.ArrayEnsure(Model.Type)).annotate({
    description: "Only list models of these types. Defaults to chat, the only type offered for sessions.",
  }),
})

export const ModelGroup = HttpApiGroup.make("server.model")
  .add(
    HttpApiEndpoint.get("model.list", "/api/model", {
      query: ListQuery,
      success: Location.response(Schema.Array(Model.Info)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "model.list",
          summary: "List models",
          description:
            "Retrieve the current snapshot of available models of the requested types, chat by default, ordered by release date within each type. The snapshot may precede initial plugin settlement.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("model.default", "/api/model/default", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        preview: Schema.optional(Schema.Literal("true")),
        sessionID: Schema.optional(Session.ID),
        agent: Schema.optional(Agent.ID),
        model: Schema.optional(Schema.String),
      }),
      success: Schema.Struct({
        ...Location.response(Schema.UndefinedOr(Model.Info)).fields,
        route: Schema.optional(
          Schema.Struct({
            agent: Agent.ID,
            model: Model.Ref,
            agentSource: Schema.Literals(["override", "session", "server"]),
            modelSource: Schema.Literals(["override", "session", "agent", "previous", "server"]),
          }),
        ),
      }),
      error: [InvalidRequestError, SessionNotFoundError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "model.default",
          summary: "Get default model or preview the selected chat route",
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "model",
      description: "Experimental model routes.",
    }),
  )
