import { expect, test } from "bun:test"
const register = require("../../desktop/plugins/details/review.js")

function host(action: string, answer?: string, key = "local") {
  const calls: string[][] = []
  const alerts: string[] = []
  const choices = [action, answer]
  const services = {
    System: { CopyText: (body: string) => alerts.push(body) },
    Servers: { Endpoint: () => ({ key, sameMachine: key === "local" }) },
    Sessions: {
      Routed: () => ({ id: "ses_example", directory: "/project" }),
      Open: () => [{ id: "ses_base", directory: "/project" }],
    },
    Dialog: {
      SelectAsync: () => choices.shift(),
      PromptAsync: () => answer,
      ConfirmAsync: ({ confirmLabel }: { confirmLabel?: string }) => confirmLabel === "Copy report",
      AlertAsync: ({ body }: { body: string }) => alerts.push(body),
    },
    Process: {
      RunAsync: ({ args }: { args: string[] }) => {
        calls.push(args)
        return {
          ok: true,
          stdout: JSON.stringify({
            tools: {
              calls: [
                { name: "build", status: "completed" },
                { name: "build", status: "running" },
              ],
            },
            sessions: [{ index: 0, running: true, retry: { attempt: 2 }, approvals: 1, queued: 2 }],
            delta: { busyMs: 52 },
            sources: [],
            citations: [],
            routines: [],
          }),
        }
      },
    },
  }
  let command!: { run: () => Promise<void> }
  register({
    GetService: (name: keyof typeof services) => services[name],
    AddCommand: (cmd: typeof command) => (command = cmd),
  })
  return { calls, alerts, run: () => command.run() }
}

test("desktop refuses remote sessions, cancellation and unconfirmed compaction", async () => {
  for (const app of [host("ready", undefined, "remote"), host("compact"), host("compare")]) {
    await app.run()
    expect(app.calls).toEqual([])
  }
})

test("desktop uses final tool state, recorded retries and CLI baseline delta", async () => {
  for (const [action, answer, result] of [
    ["verify", "build", "running"],
    ["inspect", "0", "lastRecordedRetry"],
    ["compare", "ses_base", "busyMs"],
  ]) {
    const app = host(action, answer)
    await app.run()
    expect(app.calls[0]).toContain("ses_example")
    expect(app.alerts[0]).toContain(result)
  }
  const app = host("diagnostics")
  await app.run()
  expect(app.calls).toHaveLength(4)
  expect(app.calls.every((args) => args.includes("--sanitize"))).toBe(true)
})
