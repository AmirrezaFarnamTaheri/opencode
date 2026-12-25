import { OpenCode, type SessionInfo } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Effect } from "effect"
import { EOL } from "node:os"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServerConnection } from "../../../services/server-connection"
import { errorMessage } from "../../../util/error"

export default Runtime.handler(Commands.commands.session.commands.inspect, (input) =>
  Effect.gen(function* () {
    const server = yield* ServerConnection.resolve()
    const client = OpenCode.make({ baseUrl: server.endpoint.url, headers: Service.headers(server.endpoint) })
    const result = yield* Effect.tryPromise({
      try: async (signal) => {
        const [root, active] = await Promise.all([
          client.session.get({ sessionID: input.sessionID }, { signal }),
          client.session.active({ signal }),
        ])
        const queue: SessionInfo[] = [root]
        const indices = new Map([[root.id, 0]])
        const sessions = []
        for (const info of queue) {
          const sessionID = info.id
          const [permissions, inbox, usage] = await Promise.all([
            client.permission.list({ sessionID }, { signal }),
            client.session.inbox.list({ sessionID }, { signal }),
            client.experimental.session
              .contextUsage({ sessionID, includeText: false }, { signal })
              .catch(() => undefined),
          ])
          const retry = input.retries ? usage?.lastRetry : undefined
          const window = usage?.window
          sessions.push({
            index: sessions.length,
            parent: info.parentID ? indices.get(info.parentID) : undefined,
            id: input.sanitize ? undefined : sessionID,
            projectID: input.sanitize ? undefined : info.projectID,
            running: active[sessionID]?.type === "running",
            retry: retry
              ? {
                  attempt: retry.attempt,
                  at: retry.at,
                  active: active[sessionID]?.type === "running" && retry.at > Date.now(),
                  reason: input.sanitize ? undefined : retry.error,
                }
              : undefined,
            approvals: permissions.length,
            queued: inbox.length,
            outcome: info.outcome,
            cost: info.cost,
            budget: usage?.budget,
            savedApprovalPolicy: input.sanitize ? undefined : usage?.savedApprovalPolicy,
            context:
              usage && window
                ? {
                    estimated: usage.estimatedTotal,
                    limit: window.limit,
                    compactions: usage.compactionCount,
                    trigger: window.compactionTrigger,
                    atTrigger:
                      window.compactionTrigger === undefined
                        ? undefined
                        : usage.estimatedTotal >= window.compactionTrigger,
                  }
                : null,
          })
          const cursors = new Set<string>()
          let cursor: string | undefined
          do {
            const page = await client.session.list({ parentID: sessionID, cursor }, { signal })
            for (const child of page.data) {
              if (child.parentID !== sessionID || indices.has(child.id)) continue
              indices.set(child.id, queue.length)
              queue.push(child)
            }
            cursor = page.cursor.next ?? undefined
            if (cursor && cursors.has(cursor)) throw new Error("Repeated session cursor")
            if (cursor) cursors.add(cursor)
          } while (cursor)
        }
        const target = sessions[0]
        let compact =
          input.compactIfNeeded &&
          target.context?.atTrigger === true &&
          !target.budget?.blocked &&
          !active[root.id] &&
          !target.approvals &&
          !target.queued
        let compactionID: string | undefined
        if (compact) {
          const [current, permissions, inbox] = await Promise.all([
            client.session.active({ signal }),
            client.permission.list({ sessionID: root.id }, { signal }),
            client.session.inbox.list({ sessionID: root.id }, { signal }),
          ])
          compact = !current[root.id] && !permissions.length && !inbox.length
          if (compact) compactionID = (await client.session.compact({ sessionID: root.id }, { signal })).id
        }
        return {
          compactionRequested: input.compactIfNeeded ? compact : undefined,
          compactionID: input.sanitize ? undefined : compactionID,
          running: sessions.filter((row) => row.running).length,
          sessions,
        }
      },
      catch: (cause) => cause,
    })
    process.stdout.write(JSON.stringify(result, null, 2) + EOL)
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write((input.sanitize ? "Session inspection failed" : errorMessage(error)) + EOL)
        process.exitCode = 1
      }),
    ),
  ),
)
