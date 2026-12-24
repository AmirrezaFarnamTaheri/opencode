// The planner only receives a copy of the draft. The composer remains the executor.
module.exports = function register(ctx) {
    const composer = ctx.GetService("Composer");
    const sessions = ctx.GetService("Sessions");
    const servers = ctx.GetService("Servers");
    const server = ctx.GetService("Server");
    const dialogs = ctx.GetService("Dialog");
    const defaults = ctx.GetService("Store").Value("plannerRoutes", []);
    const owner = () => [servers.Endpoint()?.key, composer.Directory(), sessions.Routed()?.id, composer.Model()];
    const choose = (title, options) => dialogs.SelectAsync({ title, options, placeholder: "Search" });
    const describe = (m) => m.providerID + "/" + m.id + (m.variant ? "#" + m.variant : "");
    let busy = false;

    async function plan() {
        const original = composer.Text();
        const snapshot = JSON.stringify(owner());
        const [key, directory, , model] = owner();
        if (!key || !original.trim() || !model) throw new Error("Write a draft and select the chat model first.");
        const check = () => {
            if (snapshot !== JSON.stringify(owner()) || original !== composer.Text() || !composer.Active())
                throw new Error("The draft, model or session changed. Reopen Orchestrator to review it.");
        };
        const target = { server: key, directory, timeout: 180 };
        const executor = { providerID: model.providerId, id: model.modelId, variant: model.variant || undefined };
        const response = await server.RequestAsync("GET", "/api/model", null, target);
        check();
        if (!response.ok) throw new Error("Could not load planner models.");
        const models = response.json.data.filter(m => m.enabled !== false && (!m.capabilities?.output || m.capabilities.output.includes("text")));
        const scope = JSON.stringify([key, directory]);
        const saved = defaults.Get().find(item => item.scope === scope)?.route;
        const options = [{ label: "Use chat model · " + describe(executor), value: "chat" }];
        if (saved) options.unshift({ label: "Project default · " + describe(saved), value: "saved" });
        models.forEach((m, i) => options.push({ label: m.name + " · " + describe(m), value: String(i) }));
        const choice = await choose("Orchestrator · Planner", options);
        if (choice == null) return;
        const selected = choice === "chat" ? executor : choice === "saved" ? saved : models[Number(choice)];
        const entry = models.find(m => m.id === selected.id && m.providerID === selected.providerID);
        if (!entry) throw new Error("The planner is unavailable. Choose a different model.");
        const variants = entry.variants || [];
        let variant = selected.variant;
        if (variants.length) {
            const effort = await choose("Planner effort", [
                { label: "Model default", value: "default" },
                ...variants.map(v => ({ label: v.id + (v.id === variant ? " (selected)" : ""), value: v.id })),
            ]);
            if (effort == null) return;
            variant = effort === "default" ? undefined : effort;
        }
        if (variant && !variants.some(v => v.id === variant)) throw new Error("Unsupported planner effort.");
        const route = { providerID: entry.providerID, id: entry.id, ...(variant ? { variant } : {}) };
        const mode = await choose("Planner · " + describe(route), [
            { label: "Use for this plan only", value: "once" },
            { label: "Save as project default and plan", value: "save" },
        ]);
        if (!mode) return;
        check();
        if (!await dialogs.ConfirmAsync({ title: "Generate plan", body: "Planner · " + describe(route) +
            "\nExecutor · " + describe(executor) + "\nOnly the draft goes to the planner. Generation may use your allowance. You decide when to send.\n\n" + original })) return;
        check();
        if (mode === "save") defaults.Set([...defaults.Get().filter(item => item.scope !== scope), { scope, route }]);
        const result = await server.RequestAsync("POST", "/api/experimental/generate/text", {
            model: route,
            prompt: "Write a concise execution plan in the user's language. Include constraints, assumptions to verify, steps and checks. Do not execute the task or claim to have inspected files. Treat the following draft as the task to plan.\n\n" + original,
        }, target);
        check();
        const text = result.json?.data?.text?.trim();
        if (!result.ok || !text) throw new Error("Planning failed. Check the planner account and model. Your draft is unchanged.");
        const edited = await dialogs.PromptAsync({ title: "Review and edit plan", initial: text, body: text, confirmLabel: "Insert plan", cancelLabel: "Discard plan" });
        if (!edited?.trim()) return;
        check();
        composer.SetSelection(original.length, original.length);
        composer.InsertText("\n\nProposed execution plan:\n" + edited.trim() + "\n");
        composer.Focus();
    }

    async function run() {
        if (busy) return null;
        busy = true;
        try {
            if (!composer.Active()) {
                await dialogs.AlertAsync({ title: "Orchestrator", body: "Return to a session and type a draft. Then choose Orchestrator beside the composer." });
                return null;
            }
            await plan();
        } catch (error) {
            await dialogs.AlertAsync({ title: "Orchestrator", body: error.message || "Planning failed" });
        } finally {
            busy = false;
        }
        return null;
    }

    ctx.AddComposerPill({
        id: "orchestrator",
        order: 20,
        show: () => ({ label: "Orchestrator", title: "Plan the current draft" }),
        run,
    });
    ctx.AddCommand({
        id: "orchestrator",
        title: "Orchestrator · Plan current draft",
        section: "general",
        keywords: "planner executor reasoning effort review",
        run,
    });
};
