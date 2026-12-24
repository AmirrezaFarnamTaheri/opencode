import { test, expect } from "bun:test"
const register = require("../../desktop/plugins/details/orchestrator.js")
function fixture(change = "", mode = "once") {
  let draft = "private draft"
  let session = "ses_1"
  let saved: unknown[] = []
  const calls: unknown[] = []
  const alerts: string[] = []
  const inputs = ["0", "high", mode]
  const services = {
    Composer: {
      Active: () => true,
      Text: () => draft,
      Directory: () => "/work",
      Model: () => ({ providerId: "chat", modelId: "executor" }),
      SetSelection: () => true,
      InsertText: (text: string) => {
        draft += text
      },
      Focus: () => {},
    },
    Sessions: { Routed: () => ({ id: session }) },
    Servers: { Endpoint: () => ({ key: "local" }) },
    Store: {
      Value: () => ({
        Get: () => saved,
        Set: (items: unknown[]) => {
          saved = items
        },
      }),
    },
    Dialog: {
      SelectAsync: () => inputs.shift(),
      ConfirmAsync: () => true,
      PromptAsync: () => (change === "discard" ? null : "edited plan"),
      AlertAsync: ({ body }: { body: string }) => alerts.push(body),
    },
    Server: {
      RequestAsync: (method: string, url: string, body: unknown) => {
        if (method === "GET")
          return {
            ok: true,
            json: { data: [{ providerID: "other", id: "planner", name: "Plan", variants: [{ id: "high" }] }] },
          }
        calls.push({ url, body })
        if (change === "session") session = "ses_2"
        if (change === "draft") draft = "changed draft"
        return { ok: true, json: { data: { text: "proposed plan" } } }
      },
    },
  }
  let run!: () => Promise<void>
  register({
    GetService: (name: keyof typeof services) => services[name],
    AddCommand: (command: { run: typeof run }) => {
      run = command.run
    },
  })
  return { run, draft: () => draft, saved: () => saved, calls, alerts }
}

test("Orchestrator asks a separate planner and only inserts the edited result", async () => {
  const app = fixture()
  await app.run()
  expect(app.calls).toEqual([
    {
      url: "/api/experimental/generate/text",
      body: {
        model: { providerID: "other", id: "planner", variant: "high" },
        prompt: expect.stringContaining("private draft"),
      },
    },
  ])
  expect(app.draft()).toBe("private draft\n\nProposed execution plan:\nedited plan\n")
  expect(app.saved()).toEqual([])
})
test("Orchestrator rejects stale results, honors discard and saves only when requested", async () => {
  for (const change of ["session", "draft", "discard"]) {
    const app = fixture(change, "save")
    await app.run()
    expect(app.saved()).toHaveLength(1)
    expect(app.draft()).toBe(change === "draft" ? "changed draft" : "private draft")
    expect(app.alerts).toHaveLength(change === "discard" ? 0 : 1)
  }
})
