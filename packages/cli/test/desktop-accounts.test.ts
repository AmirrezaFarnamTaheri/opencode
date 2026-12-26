import { expect, test } from "bun:test"
const register = require("../../desktop/plugins/details/accounts.js")
function fixture(picks: string[], input = "", approve = true) {
  const saved = [{ integrationID: "test", id: "one", value: { type: "key", key: "test-existing" } }]
  const alerts: unknown[] = []
  const copied: string[] = []
  let run!: () => Promise<void>
  let secret = false
  const services = {
    Servers: { Endpoint: () => ({ key: "local", sameMachine: true }) },
    Sessions: { Routed: () => null },
    Server: {
      RequestAsync: (method: string, path: string, body: (typeof saved)[number]) => {
        if (method === "POST") saved.push(body)
        return {
          ok: true,
          json: {
            data:
              path === "/api/integration"
                ? [
                    {
                      id: "test",
                      name: "Test",
                      methods: [{ type: "key" }],
                      connections: [{ id: "one", label: "First", type: "credential", method: "key" }],
                    },
                  ]
                : saved,
          },
        }
      },
    },
    Dialog: {
      SelectAsync: () => picks.shift(),
      PromptAsync: (opts: { secret: boolean }) => {
        secret = opts.secret
        return input
      },
      ConfirmAsync: () => approve,
      AlertAsync: (opts: unknown) => alerts.push(opts),
    },
    System: { CopyText: (key: string) => copied.push(key) },
  }
  register(
    {
      GetService: (k: keyof typeof services) => services[k],
      AddSettingsPage: () => ({}),
      AddComposerPill: () => {},
      AddCommand: (c: { run: typeof run }) => (run = c.run),
    },
    {},
  )
  return { run, saved, alerts, copied, secret: () => secret }
}
test("bulk entry masks keys, skips saved and repeated keys and keeps the selected account", async () => {
  const app = fixture(["keys", "test", "@add"], "test-existing, a, b,a")
  await app.run()
  expect(app.secret()).toBe(true)
  expect(app.saved.map((c) => c.value.key)).toEqual(["test-existing", "a", "b"])
  expect(app.saved[1]).toMatchObject({ activate: false })
  expect(JSON.stringify(app.alerts)).not.toContain("test-existing")
})
test("invalid or cancelled bulk input saves nothing", async () => {
  for (const input of ["a,,b", "a,b"]) {
    const app = fixture(["keys", "test", "@add"], input, input.includes(",,"))
    await app.run()
    expect(app.saved).toHaveLength(1)
  }
})
test("copy and reveal are separate confirmed actions", async () => {
  for (const action of ["show", "copy"])
    for (const allow of [false, true]) {
      const app = fixture(["keys", "test", "one", action], "", allow)
      await app.run()
      expect(app.copied).toEqual(allow && action === "copy" ? ["test-existing"] : [])
      expect(JSON.stringify(app.alerts).includes("test-existing")).toBe(allow && action === "show")
    }
})
test("local routing controls preserve unrelated switches and use explicit consent", async () => {
  for (const choice of ["0", "@strategy"]) {
    const picks = ["health", "example", choice, "least-used"]
    const updates: string[][] = []
    const report = {
      accounts: [
        {
          id: "example",
          routing: { strategy: "priority", off: ["two"] },
          connections: [
            { id: "one", method: "key", status: "configured" },
            { id: "two", method: "oauth", status: "configured" },
          ],
        },
      ],
    }
    let run!: () => Promise<void>
    const services = {
      Servers: { Endpoint: () => ({ key: "local", sameMachine: true }) },
      Dialog: { SelectAsync: () => picks.shift(), ConfirmAsync: () => true, AlertAsync: () => {} },
      Process: {
        RunAsync: ({ args }: { args: string[] }) => {
          if (args.includes("--routing")) updates.push(args)
          return { ok: true, stdout: args.includes("--health") ? JSON.stringify(report) : "" }
        },
      },
    }
    register(
      {
        GetService: (k: keyof typeof services) => services[k],
        AddSettingsPage: () => ({}),
        AddComposerPill: () => {},
        AddCommand: (c: { run: typeof run }) => (run = c.run),
      },
      {},
    )
    await run()
    expect(updates).toHaveLength(1)
    expect(JSON.parse(updates[0][3])).toEqual({
      provider: "example",
      strategy: choice === "0" ? "priority" : "least-used",
      off: choice === "0" ? ["two", "one"] : ["two"],
      expected: report.accounts[0].routing,
    })
  }
})
