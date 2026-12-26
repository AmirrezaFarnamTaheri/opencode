module.exports = function register(ctx, ui) {
  const dialogs = ctx.GetService("Dialog")
  const process = ctx.GetService("Process")
  const servers = ctx.GetService("Servers")
  const local = () => servers.Endpoint()?.key === "local" && servers.Endpoint()?.sameMachine === true
  const select = (title, options) => dialogs.SelectAsync({ title, options, placeholder: "Search accounts or actions" })
  const strategies = [
    ["default", "Saved default or configured pool"],
    ["round-robin", "Round robin · alternate accounts"],
    ["least-used", "Least used · fewest session steps"],
    ["priority", "Priority · first ready account"],
  ]
  async function command(args) {
    if (!local()) throw Error("Switch to This computer to manage local accounts.")
    const result = await process.RunAsync({ program: "opencode", args: ["auth", "list", ...args], timeout: 120 })
    if (!result.ok) throw Error("Could not read or update local accounts. Check the local service.")
    return result.stdout.trim() ? JSON.parse(result.stdout) : null
  }
  const server = ctx.GetService("Server")
  async function request(method, path, body = null) {
    if (!local()) throw Error("Select This computer first.")
    const directory = ctx.GetService("Sessions").Routed()?.directory
    const response = await server.RequestAsync(method, path, body, { server: "local", directory, timeout: 30 })
    if (!local() || !response.ok) throw Error("Local credential operation failed.")
    return response.json.data
  }
  async function keys() {
    const integrations = await request("GET", "/api/integration")
    if (!integrations.length) {
      await dialogs.AlertAsync({
        title: "Providers are starting",
        body: "Wait for the local server to finish loading providers, then open API keys again.",
      })
      return
    }
    const choices = integrations.filter(
      (i) =>
        i.methods.some((m) => m.type === "key" && !m.form) ||
        i.connections.some((c) => c.type === "credential" && c.method === "key"),
    )
    const id = await select(
      "API keys · This computer",
      choices.map((i) => ({ label: i.name + " · " + i.id, value: i.id })),
    )
    const provider = choices.find((i) => i.id === id)
    if (!provider) return
    const saved = provider.connections.filter((c) => c.type === "credential" && c.method === "key")
    const options = saved.map((c, i) => ({ label: i + 1 + ". " + (c.label || "API key") + " · ••••••••", value: c.id }))
    if (provider.methods.some((m) => m.type === "key" && !m.form))
      options.unshift({ label: "Add keys · comma separated", value: "@add" })
    const choice = await select(provider.name + " · saved keys", options)
    if (!choice) return
    if (choice === "@add") {
      const input = await dialogs.PromptAsync({
        title: "Add keys to " + provider.name,
        secret: true,
        placeholder: "key1, key2, key3",
        body: "One or more keys, separated by commas. Existing accounts stay selected.",
        confirmLabel: "Review",
      })
      if (!input) return
      const parts = input.split(",").map((k) => k.trim())
      if (parts.length > 100 || parts.some((k) => !k || /[\r\n]/.test(k)))
        throw Error("Enter 1–100 keys without empty entries or line breaks.")
      const unique = [...new Set(parts)]
      if (
        !(await dialogs.ConfirmAsync({
          title: "Save up to " + unique.length + " keys for " + provider.name + "?",
          body: "Skip duplicates. Keys are saved in the local OpenCode credential database.",
        }))
      )
        return
      const existing = (await request("GET", "/api/credential"))
        .filter((c) => c.integrationID === id && c.value.type === "key")
        .map((c) => c.value.key)
      let added = 0
      for (const key of unique) {
        if (existing.includes(key)) continue
        try {
          await request("POST", "/api/credential", {
            integrationID: id,
            value: { type: "key", key },
            activate: false,
            label: "API key " + (saved.length + added + 1),
          })
          added++
        } catch {
          throw Error(added + " saves confirmed. Refresh before retrying. No keys were removed.")
        }
      }
      await dialogs.AlertAsync({
        title: "Keys saved",
        body:
          added +
          " added · " +
          (parts.length - added) +
          " duplicates skipped. Choose a balancing strategy in Accounts to rotate keys.",
      })
      return
    }
    const item = saved.find((c) => c.id === choice)
    if (!item) return
    const action = await select(provider.name + " · " + item.label, [
      { label: "Show key until dismissed", value: "show" },
      { label: "Copy key to system clipboard", value: "copy" },
    ])
    if (
      !action ||
      !(await dialogs.ConfirmAsync({
        title: action === "copy" ? "Copy this key?" : "Show this key?",
        body:
          action === "copy"
            ? "Clipboard history and other applications may retain this key."
            : "Anyone viewing your screen can see this key.",
      }))
    )
      return
    const entry = (await request("GET", "/api/credential")).find(
      (c) => c.integrationID === id && c.id === choice && c.value.type === "key",
    )
    if (!entry) throw Error("This key is no longer available.")
    if (action === "copy") ctx.GetService("System").CopyText(entry.value.key)
    else await dialogs.AlertAsync({ title: "Private API key", body: entry.value.key, okLabel: "Hide key" })
  }
  function accountLabel(account, c, i) {
    const { strategy, off } = account.routing || { strategy: "default", off: [] }
    const stats = account.usage?.[c.id] || {}
    const seconds = Math.ceil((stats.until - Date.now()) / 1000)
    const state = !c.id
      ? "Environment"
      : off.includes(c.id)
        ? "Off"
        : c.status !== "configured"
          ? c.status
          : account.pool && !account.pool.members?.includes(c.id)
            ? "Outside pool"
            : seconds > 0
              ? (account.pool || strategy !== "default" ? "Resting " : "Rate limited · ") + seconds + "s"
              : !account.pool && strategy === "default" && !c.savedDefault
                ? "Standby"
                : "Ready"
    return (
      i +
      1 +
      ". " +
      (c.label || c.method) +
      (c.savedDefault ? " ★" : "") +
      " · " +
      state +
      " · " +
      (stats.steps || 0) +
      " steps · " +
      (stats.tokens || 0) +
      " tokens · " +
      (stats.errors || 0) +
      " errors" +
      (stats.last ? " · Last used " + new Date(stats.last).toLocaleString() : "")
    )
  }
  async function run(screenName, providerID) {
    try {
      const screen =
        screenName ||
        (await select("Accounts", [
          { label: "Usage, rest timers and load balancing", value: "health" },
          { label: "API keys · add, show or copy", value: "keys" },
        ]))
      if (!screen) return null
      if (screen === "keys") {
        try {
          await keys()
        } catch (error) {
          await dialogs.AlertAsync({
            title: "API keys",
            body: /^([0-9]+ saves confirmed|Enter 1–100|This key is no longer)/.test(error.message)
              ? error.message
              : "Could not access local keys. Check your connection.",
          })
        }
        return null
      }
      const report = providerID && summary ? summary : await command(["--health"])
      const providers = report.accounts.filter((a) => a.connections.length)
      const id =
        providerID ||
        (await select("Accounts · local server", [
          { label: "Workspace allowance and reset times", value: "@usage" },
          ...providers.map((a) => ({
            label: a.id + " · " + a.connections.length + " connections · " + a.status,
            value: a.id,
          })),
        ]))
      if (!id) return null
      if (id === "@usage") {
        await dialogs.AlertAsync({ title: "Workspace allowance", body: JSON.stringify(report.workspace, null, 2) })
        return null
      }
      const account = providers.find((a) => a.id === id)
      if (!account.routing) throw Error("Update the local CLI to manage account routing.")
      const { strategy, off } = account.routing
      const options = [{ label: "Balance · " + strategy, value: "@strategy" }]
      account.connections.forEach((c, i) => options.push({ value: String(i), label: accountLabel(account, c, i) }))
      const pick = await select(id + " · ★ saved default · since server start", options)
      if (pick == null) return null
      if (id === "github-copilot" || account.pool?.invalid)
        throw Error("Routing unavailable for this provider or pool configuration.")
      let next = strategy,
        disabled = off.filter((x) => account.connections.some((c) => c.id === x))
      if (pick === "@strategy") {
        next = await select(
          "Balance eligible saved accounts",
          strategies.map(([value, label]) => ({ value, label })),
        )
        if (!next || next === strategy) return null
      } else {
        const c = account.connections[Number(pick)]
        if (!c.id || c.method === "external") throw Error("This connection is managed externally.")
        disabled = off.includes(c.id) ? disabled.filter((x) => x !== c.id) : [...disabled, c.id]
      }
      const title =
        pick === "@strategy"
          ? "Use " + next + " for " + id + "?"
          : (off.includes(account.connections[Number(pick)].id) ? "Enable" : "Disable") +
            " account " +
            (Number(pick) + 1) +
            " for " +
            id +
            "?"
      if (
        await dialogs.ConfirmAsync({
          title,
          body: "Applies to new model requests on this computer. Your saved default stays unchanged. Disabling it in default mode can block requests.",
        })
      ) {
        await command([
          "--routing",
          JSON.stringify({ provider: id, strategy: next, off: disabled, expected: account.routing }),
        ])
        await dialogs.AlertAsync({ title: "Routing saved", body: id + " · " + next + " · " + disabled.length + " off" })
      }
    } catch (error) {
      await dialogs.AlertAsync({ title: "Account routing", body: error.message })
    }
    return null
  }

  let summary,
    loading = false
  async function refresh() {
    if (loading || !local()) return
    loading = true
    page.Refresh()
    try {
      summary = await command(["--health"])
    } catch {
      summary = null
    } finally {
      loading = false
      page.Refresh()
    }
  }
  const page = ctx.AddSettingsPage({
    id: "account-routing",
    title: "Accounts & keys",
    icon: "info",
    entries: [{ id: "account-routing", title: "Accounts & keys", keywords: "usage rest load balance import API keys" }],
    render: () => {
      if (!local()) return ui.text("Select This computer to manage saved keys and account routing.")
      const rows = [
        ui.text("Local accounts · usage since server start"),
        ui.button({
          key: "keys",
          text: "Add, show or copy API keys",
          onPress: async () => {
            await run("keys")
            await refresh()
          },
        }),
        ui.button({ key: "refresh", text: loading ? "Loading…" : "Refresh usage and limits", onPress: refresh }),
      ]
      if (summary === null) rows.push(ui.text("Could not load accounts. Check the local service."))
      if (summary && !summary.accounts.length)
        rows.push(ui.text("No accounts reported. Refresh after providers finish loading or add an API key."))
      if (summary) {
        for (const budget of summary.workspace?.budgets || [])
          rows.push(ui.text(budget.scope + " · " + budget.remaining + " remaining of " + budget.limit))
        summary.accounts.forEach((a, i) => {
          if (!a.connections.length) return
          rows.push(
            ui.button({
              key: "provider-" + i,
              text: a.id + " · " + (a.routing?.strategy || "default") + " · Manage",
              onPress: async () => {
                await run("health", a.id)
                await refresh()
              },
            }),
          )
          a.connections.forEach((c, j) => rows.push(ui.text(accountLabel(a, c, j))))
        })
      }
      return ui.col({ key: "account-routing", w: "full", gap: 12 }, rows)
    },
  })
  ctx.AddComposerPill({
    id: "accounts",
    order: 21,
    show: () => (local() ? { label: "Accounts", title: "Usage, rest timers and load balancing" } : null),
    run: () => run(),
  })
  ctx.AddCommand({
    id: "accounts",
    title: "Accounts · health and load balancing",
    section: "general",
    keywords: "keys usage rotation resting limits",
    enabled: local,
    run: () => run(),
  })
}
