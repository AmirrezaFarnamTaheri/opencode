import { test, expect } from "bun:test"
const register = require("../../desktop/plugins/details/orchestrator.js")
function fixture(change = "", mode = "once", action = "planner") {
  let draft = "private draft"
  let session = "ses_1"
  let saved: unknown[] = []
  const calls: unknown[] = []
  const alerts: string[] = []
  const inputs = [action, change === "baseline" ? "save" : "0", "high", mode]
  const services = {
    Composer: {
      Active: () => change !== "settings",
      Text: () => draft,
      Directory: () => "/work",
      Model: () => ({ providerId: "chat", modelId: "executor" }),
      SetModel: (...args: unknown[]) => calls.push(args),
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
      PromptAsync: ({ initial }: { initial: string }) =>
        action === "evaluate" ? initial : change === "discard" ? null : "edited plan",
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
  let pill!: { show: () => { label: string }; run: typeof run }
  register(
    {
      GetService: (name: keyof typeof services) => services[name],
      AddComposerPill: (item: typeof pill) => {
        pill = item
      },
      AddCommand: (command: { run: typeof run }) => {
        run = command.run
      },
    },
    async () => ({
      steps: 4,
      retries: 1,
      failedSteps: 1,
      busyMs: 450,
      tools: [
        { name: "read", count: 2, failed: 0, cumulativeMs: 400 },
        { name: "grep", count: 2, failed: 1, cumulativeMs: 50 },
      ],
    }),
  )
  return { run, pill, draft: () => draft, saved: () => saved, calls, alerts }
}

test("Orchestrator is available beside the composer and explains the Settings case", async () => {
  const app = fixture()
  expect(app.pill.show().label).toBe("Orchestrator")
  await app.pill.run()
  expect(app.draft()).toContain("edited plan")
  const settings = fixture("settings")
  await settings.run()
  expect(settings.calls).toEqual([])
  expect(settings.alerts[0]).toContain("Return to a session")
})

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
test("executor changes without generation and quick planning uses the chat model", async () => {
  const app = fixture("", "once", "executor")
  await app.run()
  expect(app.calls).toEqual([["other", "planner", "high"]])
  const quick = fixture("", "once", "quick")
  await quick.run()
  expect(quick.calls).toHaveLength(0)
  expect(quick.alerts[0]).toContain("unavailable")
})
test("improvement action only stages an editable request", async () => {
  const app = fixture("", "once", "improve")
  await app.run()
  expect(app.calls).toHaveLength(0)
  expect(app.draft()).toContain("rollback")
})
test("evaluation prioritizes failures without sending drafts or saving their contents", async () => {
  const app = fixture("", "once", "evaluate")
  await app.run()
  expect(app.draft()).toContain("Tool grep had 1 failures")
  expect(app.calls).toEqual([])
  const baseline = fixture("baseline", "once", "evaluate")
  await baseline.run()
  expect(baseline.saved()).toHaveLength(1)
  expect(JSON.stringify(baseline.saved())).not.toContain("private draft")
})
