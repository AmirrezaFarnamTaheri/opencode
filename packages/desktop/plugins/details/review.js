// Local checkout commands must never target a remote session or a remote workspace path.
module.exports = function register(ctx) {
    const dialogs = ctx.GetService("Dialog");
    const sessions = ctx.GetService("Sessions");
    const servers = ctx.GetService("Servers");
    const process = ctx.GetService("Process");
    const local = () => servers.Endpoint()?.key === "local" && servers.Endpoint()?.sameMachine === true && !!sessions.Routed()?.directory;
    const prompt = async (title) => (await dialogs.PromptAsync({ title }))?.trim();
    const show = (title, body) => dialogs.AlertAsync({ title, body: typeof body === "string" ? body : JSON.stringify(body, null, 2) });
    const choose = (title, options) => dialogs.SelectAsync({ title, placeholder: "Search", options });
    const actions = {
        inspect: "Activity, delegation and context",
        compact: "Compact at the context threshold",
        verify: "Verify the final tool call",
        compare: "Compare with a baseline session",
        sources: "Browse evidence and citations",
        capture: "Save a private offline snapshot",
        check: "Verify an offline snapshot",
        notes: "Manage worktree notes",
        recall: "Recall shared notes and sources",
        ready: "Check connectors, skills and routines",
        routine: "Run an idle routine",
        health: "View local account health",
        diagnostics: "Review sanitized diagnostics",
    };
    ctx.AddCommand({
        id: "review", title: "Review session and evidence", section: "session", requiresSession: true,
        keywords: Object.values(actions).join(" "), enabled: local,
        run: async () => {
            if (!local()) return null;
            const { id, directory } = sessions.Routed();
            const run = async (args, allowStatus = false) => {
                if (!local() || sessions.Routed().id !== id || sessions.Routed().directory !== directory) throw new Error("Session changed. Review again.");
                const result = await process.RunAsync({ program: "opencode", args, cwd: directory, timeout: 120 });
                if (!result.ok && !(allowStatus && result.stdout)) throw new Error("The local command failed. Check the selection and local server.");
                return result.stdout.trim() ? JSON.parse(result.stdout) : "Saved";
            };
            const inspect = ["session", "inspect", id];
            const receipt = ["session", "export", id, "--receipt"];
            const readiness = ["readiness", "--directory", directory];
            const notes = ["project-notes", "--directory", directory];
            try {
                const action = await choose("Review session", Object.entries(actions).map(([value,label]) => ({label,value})));
                const title = actions[action];
                if (!title) return null;
                if (action === "inspect") {
                    const { sessions: rows } = await run([...inspect, "--retries"]);
                    const index = await choose(title, rows.map(row => ({
                        label: (row.parent == null ? "Root" : "#" + row.parent + " → #" + row.index) +
                            (row.running ? " · running" : " · idle") + " · " + row.approvals + " approvals · " + row.queued + " queued" +
                            (row.context?.atTrigger ? " · context threshold reached" : ""),
                        value: String(row.index),
                    })));
                    if (index != null) {
                        const { retry, ...row } = rows[Number(index)];
                        await show(title, { ...row, lastRecordedRetry: retry });
                    }
                }
                if (action === "compact" && await dialogs.ConfirmAsync({title, body:"Request compaction only if idle and at threshold? This may incur model charges."})) {
                    const result = await run([...inspect, "--compact-if-needed"]);
                    await show(title, result.compactionRequested ? "Requested. Check activity for progress." : "Skipped. Check context, activity and pending requests.");
                }
                if (action === "verify") {
                    const tool = await prompt("Exact tool name");
                    if (tool) {
                        const calls = (await run(receipt)).tools.calls;
                        const call = calls.reverse().find(item => item.name === tool);
                        await show(title, tool + " · " + (call?.status || "absent"));
                    }
                }
                if (action === "compare") {
                    const baseline = await prompt("Baseline session ID");
                    if (baseline && /^ses_[a-zA-Z0-9_-]+$/.test(baseline)) await show(title, (await run([...receipt, "--compare", baseline])).delta);
                    else if (baseline) throw new Error("Invalid session ID");
                }
                if (action === "sources") {
                    const report = await run(receipt);
                    const items = [...report.sources, ...report.citations, ...report.tools.calls];
                    if (!items.length) return await show(title, "No evidence recorded.") || null;
                    const key = await choose(title, items.map((item, i) => ({label: item.url || item.name || item.mime || "Source", value: String(i)})));
                    if (key != null) await show(title, items[Number(key)]);
                }
                if (action === "capture" || action === "check") {
                    const file = await prompt(action === "capture" ? "Absolute source file path" : "Absolute snapshot path");
                    if (!file) return null;
                    if (action === "capture") {
                        const output = await prompt("New private snapshot file (absolute path)");
                        if (output && await dialogs.ConfirmAsync({title, body:"Save the source path and full contents of " + file + " in " + output + "? Only save material you can retain."}))
                            await show(title, await run(["evidence", file, "--snapshot", output]));
                    } else {
                        const source = await prompt("Optional current source path (leave empty for offline verification)");
                        await show(title, await run(["evidence", file, "--verify", ...(source ? ["--source", source] : [])], true));
                    }
                }
                if (action === "recall") await show(title, await run([...notes, "--recall"]));
                if (action === "notes") {
                    const list = await run(notes);
                    const key = await choose(title, [{label:"New note", value:"new"}, ...list.map((note,i) => ({label:note.title,value:String(i)}))]);
                    if (key == null) return null;
                    const note = list[Number(key)];
                    const name = note?.title || await prompt("Note title");
                    if (!name) return null;
                    const op = note ? await choose(name, ["view","edit",note.shared ? "unshare" : "share","forget"].map(value => ({label:value,value}))) : "edit";
                    if (!op) return null;
                    if (op === "view") await show(name, note);
                    else {
                        const text = op === "edit" ? await prompt("New private note text") : undefined;
                        if (op === "edit" && !text) return null;
                        const flags = text ? ["--text", text] : op === "share" ? ["--share", "--days", "7"] : ["--" + op];
                        if (await dialogs.ConfirmAsync({title:name, body:op === "share" ? "Share across worktrees for seven days?" : op + " this note?"}))
                            await show(title, await run([...notes, "--title", name, ...flags]));
                    }
                }
                if (action === "ready") await show(title, await run(readiness));
                if (action === "routine") {
                    const idle = (await run(readiness)).routines.filter(r => r.status === "active" && !r.running);
                    if (!idle.length) return await show(title, "No active idle routines.") || null;
                    const selected = await choose(title, idle.map(r => ({label:r.name, value:r.id})));
                    if (selected && await dialogs.ConfirmAsync({title, body:"Run " + idle.find(r => r.id === selected).name + " now?"}))
                        await show(title, await run([...readiness, "--run-routine", selected]));
                }
                if (action === "health") await show(title, await run(["auth","list","--health"]));
                if (action === "diagnostics") await show(title, {
                    activity: await run([...inspect,"--sanitize"]),
                    readiness: await run([...readiness,"--sanitize"]),
                    receipt: await run([...receipt,"--sanitize"]),
                });
            } catch {
                await show("Review unavailable", "Check the local service, file paths and selected project, then retry.");
            }
            return null;
        },
    });
};
