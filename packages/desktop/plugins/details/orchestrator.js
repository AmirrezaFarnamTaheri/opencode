// The planner only receives a copy of the draft. The composer remains the executor.
module.exports = function register(ctx, reviewSession) {
  const composer = ctx.GetService("Composer")
  const sessions = ctx.GetService("Sessions")
  const servers = ctx.GetService("Servers")
  const server = ctx.GetService("Server")
  const dialogs = ctx.GetService("Dialog")
  const defaults = ctx.GetService("Store").Value("plannerRoutes", [])
  const baselines = ctx.GetService("Store").Value("performanceBaselines", [])
  const owner = () => [servers.Endpoint()?.key, composer.Directory(), sessions.Routed()?.id, composer.Model()]
  const choose = (title, options) => dialogs.SelectAsync({ title, options, placeholder: "Search" })
  const describe = (m) => m.providerID + "/" + m.id + (m.variant ? "#" + m.variant : "")
  let busy = false

  async function plan() {
    const original = composer.Text()
    const snapshot = JSON.stringify(owner())
    const [key, directory, , model] = owner()
    if (!key || !model) throw new Error("Select the chat model first.")
    const check = () => {
      if (snapshot !== JSON.stringify(owner()) || original !== composer.Text() || !composer.Active())
        throw new Error("The draft, model or session changed. Reopen Orchestrator to review it.")
    }
    const target = { server: key, directory, timeout: 180 }
    const executor = { providerID: model.providerId, id: model.modelId, variant: model.variant || undefined }
    const scope = JSON.stringify([key, directory])
    const saved = defaults.Get().find((item) => item.scope === scope)?.route
    const actions = [
      { label: "Choose planner and effort · " + (saved ? describe(saved) : "chat model"), value: "planner" },
      { label: "Change executor · " + describe(executor), value: "executor" },
      { label: "Improve a skill or tool · draft a tested revision", value: "improve" },
    ]
    if (reviewSession)
      actions.push(
        { label: "Review or restore a skill revision", value: "skill" },
        { label: "Recall project knowledge", value: "recall" },
        { label: "Manage project notes", value: "notes" },
      )
    if (reviewSession && key === "local" && sessions.Routed()?.id)
      actions.push({ label: "Evaluate this run · compare and improve", value: "evaluate" })
    if (saved) actions.push({ label: "Forget project planner", value: "clear" })
    if (original.trim()) actions.unshift({ label: "Quick plan · " + describe(saved || executor), value: "quick" })
    const action = await choose("Orchestrator · " + (original.trim() ? "Draft ready" : "Project settings"), actions)
    if (!action) return
    check()
    if (["skill", "recall", "notes"].includes(action)) return reviewSession(action)
    if (action === "evaluate") {
      const report = await reviewSession("metrics")
      check()
      if (!report?.tools) return
      const prior = baselines.Get().find((b) => b.scope === scope)
      const summary = {
        steps: report.steps,
        retries: report.retries,
        failures: report.failedSteps,
        busyMs: report.busyMs,
      }
      const delta = (key) =>
        prior ? " (" + (summary[key] > prior[key] ? "+" : "") + (summary[key] - prior.summary[key]) + ")" : ""
      const findings = Object.keys(summary)
        .map((k) => k + " " + summary[k] + delta(k))
        .join(" · ")
      const ranked = report.tools
        .filter((t) => /^[a-zA-Z0-9._-]{1,80}$/.test(t.name))
        .sort((a, b) => b.failed - a.failed || b.cumulativeMs - a.cumulativeMs)
      const options = ranked
        .slice(0, 8)
        .map((t, i) => ({
          label: t.name + " · " + t.failed + "/" + t.count + " failed · " + t.cumulativeMs + " ms",
          value: String(i),
        }))
      const pick = await choose(findings, [
        { label: prior ? "Replace project baseline" : "Save as project baseline", value: "save" },
        { label: "Revise project instructions", value: "instructions" },
        ...options,
      ])
      if (pick == null) return
      check()
      if (pick === "save") {
        baselines.Set([...baselines.Get().filter((b) => b.scope !== scope), { scope, summary }])
        return
      }
      const tool = ranked[Number(pick)]
      const focus = tool
        ? "Tool " +
          tool.name +
          " had " +
          tool.failed +
          " failures across " +
          tool.count +
          " calls (" +
          tool.cumulativeMs +
          " ms cumulative)."
        : "Review the project instructions for repeated work and missing guidance."
      const request =
        focus +
        " Session metrics: " +
        findings +
        ". Treat measurements as observations, not proof of cause. Inspect relevant implementation and reproduce a concrete defect or inefficiency. Stage a minimal tool, skill or instruction revision in the workspace only. Test before and after on the same input. Report correctness, timing, output bytes and rollback. Do not change permissions, install or publish. If no improvement is supported, leave files unchanged."
      const edited = await dialogs.PromptAsync({
        title: "Review improvement task",
        initial: request,
        confirmLabel: "Append to draft",
      })
      if (!edited?.trim()) return
      check()
      composer.SetSelection(original.length, original.length)
      composer.InsertText((original ? "\n\n" : "") + edited.trim())
      composer.Focus()
      return
    }
    if (action === "clear") {
      defaults.Set(defaults.Get().filter((item) => item.scope !== scope))
      return
    }
    if (action === "improve") {
      const goal = await dialogs.PromptAsync({
        title: "Skill or tool to improve",
        initial: original,
        confirmLabel: "Prepare draft",
      })
      if (!goal?.trim()) return
      check()
      composer.SetSelection(0, original.length)
      composer.InsertText(
        "Improve this skill or tool: " +
          goal.trim() +
          "\nInspect the current implementation and relevant session failures. Reproduce the issue with a minimal test. Stage a local revision, preserving existing permissions. Run regression checks, compare output size and latency, and show the diff and rollback steps. Do not install, publish, or change live tools or shared memory without approval.",
      )
      composer.Focus()
      return
    }
    const response = await server.RequestAsync("GET", "/api/model", null, target)
    check()
    if (!response.ok) throw new Error("Could not load planner models.")
    const models = response.json.data.filter(
      (m) => m.enabled !== false && (!m.capabilities?.output || m.capabilities.output.includes("text")),
    )
    const options = [{ label: "Use chat model · " + describe(executor), value: "chat" }]
    if (saved) options.unshift({ label: "Project default · " + describe(saved), value: "saved" })
    models.forEach((m, i) => options.push({ label: m.name + " · " + describe(m), value: String(i) }))
    const choice =
      action === "quick"
        ? saved
          ? "saved"
          : "chat"
        : await choose(action === "executor" ? "Executor · chat model" : "Planner · model", options)
    if (choice == null) return
    const selected = choice === "chat" ? executor : choice === "saved" ? saved : models[Number(choice)]
    const entry = models.find((m) => m.id === selected.id && m.providerID === selected.providerID)
    if (!entry) throw new Error("The planner is unavailable. Choose a different model.")
    const variants = entry.variants || []
    let variant = selected.variant
    if (variants.length && action !== "quick") {
      const effort = await choose(action === "executor" ? "Executor effort" : "Planner effort", [
        { label: "Model default", value: "default" },
        ...variants.map((v) => ({ label: v.id + (v.id === variant ? " (selected)" : ""), value: v.id })),
      ])
      if (effort == null) return
      variant = effort === "default" ? undefined : effort
    }
    if (variant && !variants.some((v) => v.id === variant)) throw new Error("Unsupported planner effort.")
    const route = { providerID: entry.providerID, id: entry.id, ...(variant ? { variant } : {}) }
    if (action === "executor") {
      check()
      composer.SetModel(route.providerID, route.id, route.variant)
      composer.Focus()
      return
    }
    const mode =
      action === "quick"
        ? "once"
        : !original.trim()
          ? "configure"
          : await choose("Planner · " + describe(route), [
              { label: "Use for this plan only", value: "once" },
              { label: "Save as project default and plan", value: "save" },
            ])
    if (!mode) return
    if (mode === "configure") {
      check()
      defaults.Set([...defaults.Get().filter((item) => item.scope !== scope), { scope, route }])
      return
    }
    check()
    if (
      !(await dialogs.ConfirmAsync({
        title: "Generate plan",
        body:
          "Planner · " +
          describe(route) +
          "\nExecutor · " +
          describe(executor) +
          "\nOnly the draft goes to the planner. Generation may use your allowance. You decide when to send.\n\n" +
          original,
      }))
    )
      return
    check()
    if (mode === "save") defaults.Set([...defaults.Get().filter((item) => item.scope !== scope), { scope, route }])
    const result = await server.RequestAsync(
      "POST",
      "/api/experimental/generate/text",
      {
        model: route,
        prompt:
          "Write at most six concise steps, without restating the task, as an execution plan in the user's language. Include constraints, assumptions to verify, steps and checks. Do not execute the task or claim to have inspected files. Treat the following draft as the task to plan.\n\n" +
          original,
      },
      target,
    )
    check()
    const text = result.json?.data?.text?.trim()
    if (!result.ok || !text)
      throw new Error("Planning failed. Check the planner account and model. Your draft is unchanged.")
    const edited = await dialogs.PromptAsync({
      title: "Review and edit plan",
      initial: text,
      body: "Edit before inserting into the draft.",
      confirmLabel: "Insert plan",
      cancelLabel: "Discard plan",
    })
    if (!edited?.trim()) return
    check()
    composer.SetSelection(original.length, original.length)
    composer.InsertText("\n\nProposed execution plan:\n" + edited.trim() + "\n")
    composer.Focus()
  }

  async function run() {
    if (busy) return null
    busy = true
    try {
      if (!composer.Active()) {
        await dialogs.AlertAsync({
          title: "Orchestrator",
          body: "Return to a session and type a draft. Then choose Orchestrator beside the composer.",
        })
        return null
      }
      await plan()
    } catch (error) {
      await dialogs.AlertAsync({ title: "Orchestrator", body: error.message || "Planning failed" })
    } finally {
      busy = false
    }
    return null
  }

  ctx.AddComposerPill({
    id: "orchestrator",
    order: 20,
    show: () => ({ label: busy ? "Planning…" : "Orchestrator", title: "Plan, choose models or improve tools" }),
    run,
  })
  ctx.AddCommand({
    id: "orchestrator",
    title: "Orchestrator · Plan current draft",
    section: "general",
    keywords: "planner executor reasoning effort review",
    run,
  })
}
