// Local checkout commands must never target a remote session or a remote workspace path.
module.exports = function register(ctx) {
    const dialogs = ctx.GetService("Dialog");
    const sessions = ctx.GetService("Sessions");
    const servers = ctx.GetService("Servers");
    const tabs = ctx.GetService("Tabs");
    const process = ctx.GetService("Process");
    const local = () => servers.Endpoint()?.key === "local" && servers.Endpoint()?.sameMachine === true && !!sessions.Routed()?.directory;
    const prompt = async (title) => (await dialogs.PromptAsync({ title }))?.trim();
    const show = (title, body) => dialogs.AlertAsync({ title, body: typeof body === "string" ? body : JSON.stringify(body, null, 2) });
    const choose = (title, options) => dialogs.SelectAsync({ title, placeholder: "Search", options });
    const actions = {
        route: "Preview route and Git scope",
        fork: "Review and fork with a prompt",
        resume: "Review and resume with a prompt",
        workflow: "Edit and approve a workflow",
        recover: "Recover an unconfirmed workflow",
        inspect: "Activity, delegation and context",
        compact: "Compact at the context threshold",
        verify: "Verify the final tool call",
        compare: "Compare with a baseline session",
        dependencies: "Map local source imports",
        sources: "Browse evidence and citations",
        capture: "Save a private offline snapshot",
        check: "Verify an offline snapshot",
        notes: "Manage worktree notes",
        recall: "Recall shared notes and sources",
        skill: "Review or roll back a skill package",
        ready: "Check connectors, skills and routines",
        routine: "Run an idle routine",
        health: "View local account health",
        permissions: "Review saved permission grants",
        diagnostics: "Review and copy sanitized diagnostics",
    };
    const review = async (requested) => {
            if (!local()) return null;
            const { id, directory } = sessions.Routed();
            const run = async (args, allowStatus = false, dispatch = false) => {
                if (!local() || sessions.Routed().id !== id || sessions.Routed().directory !== directory) throw new Error("Session changed. Review again.");
                const result = await process.RunAsync({ program: "opencode", args, cwd: directory, timeout: dispatch ? 1800 : 120 });
                if (!result.ok && !(allowStatus && result.stdout)) throw new Error("The local command failed. Check the selection and local server.");
                if (dispatch) return "Command finished. Review the session for results."
                return result.stdout.trim() ? JSON.parse(result.stdout) : "Saved";
            };
            const inspect = ["session", "inspect", id];
            const receipt = ["session", "export", id, "--receipt"];
            const readiness = ["readiness", "--directory", directory];
            const notes = ["project-notes", "--directory", directory];
            try {
                const action = requested || await choose("Review session", Object.entries(actions).map(([value,label]) => ({label,value})));
                if (action === "metrics") {
                    const {tools,retries,failedSteps,steps} = await run(receipt);
                    return {retries,failedSteps,steps,busyMs:tools.busyMs,tools:tools.byTool || []};
                }
                const title = actions[action];
                if (!title) return null;
                const base = ["run", "--directory", directory, "--expect-directory", directory];
                if (["route", "fork", "resume"].includes(action)) {
                    const composer = ctx.GetService("Composer");
                    const selected = action === "route" ? composer.Model() : null;
                    const route = selected ? ["--model", selected.providerId + "/" + selected.modelId + (selected.variant ? "#" + selected.variant : "")] : [];
                    const agent = action === "route" ? composer.Agent() : null;
                    const args = [...base, "--session", id, ...route, ...(agent ? ["--agent", agent] : []), ...(action === "fork" ? ["--fork"] : [])];
                    const attachments = action === "route" ? composer.AttachmentNames() : [];
                    const report = await run([...args, "--preview"]);
                    if (action === "route") await show(title, { ...report, attachments });
                    else {
                        if (!report.localGit?.head || report.session !== id) throw new Error("Cannot guard this session");
                        const message = await prompt("Prompt for the reviewed session (no secrets)");
                        if (message && await dialogs.ConfirmAsync({title, body: JSON.stringify(report,null,2) + "\n\nSend this prompt?\n" + message}))
                            await show(title, await run([...args, "--expect-head", report.localGit.head, "--", message], false, true));
                    }
                }
                if (action === "workflow" || action === "recover") {
                    const prior = action === "recover" ? await prompt("Original workflow approval digest") : null;
                    if (action === "recover" && !prior) return null;
                    const model = await prompt("Provider/model#variant");
                    if (!model) return null;
                    const agent = await prompt("Agent name");
                    if (!agent) return null;
                    const steps = [];
                    while (true) {
                        const options = steps.map((step,i) => ({label: (i+1) + ". " + step, value:String(i)}));
                        options.push({label:"Add step",value:"add"});
                        if (steps.length) options.push({label:"Review ordered steps",value:"review"});
                        const key = await choose("Workflow · exclude secrets from prompts", options);
                        if (key == null) return null;
                        if (key === "review") break;
                        if (key === "add") {
                            const step = await prompt("Next prompt");
                            if (step) steps.push(step);
                            continue;
                        }
                        const index = Number(key);
                        const edit = await choose("Step " + (index+1), ["replace","move up","remove"].map(value => ({value,label:value})));
                        if (edit === "remove") steps.splice(index,1);
                        if (edit === "move up" && index > 0) steps.splice(index-1,0,steps.splice(index,1)[0]);
                        if (edit === "replace") steps[index] = await prompt("Replacement prompt") || steps[index];
                    }
                    const args = [...base, "--model", model, "--agent", agent, "--workflow-steps", JSON.stringify(steps)];
                    if (prior) args.push("--recover-workflow", prior);
                    const draft = await run([...args,"--preview"]);
                    if (!draft.digest || !await dialogs.ConfirmAsync({title, body: JSON.stringify(draft,null,2) + "\n\nApprove this exact workflow once? External effects may persist."})) return null;
                    await show("Workflow receipt", draft.digest + "\nKeep this digest for recovery. Check prior effects before retrying.");
                    await show(title, await run([...args, "--approve-workflow", draft.digest], false, true));
                }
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
                        if (row.id && row.id !== id && await dialogs.ConfirmAsync({title,body:JSON.stringify({ ...row, lastRecordedRetry: retry },null,2),confirmLabel:"Open session"})) {
                            tabs.Open({server:"local",sessionId:row.id});
                        } else if (row.id === id || !row.id) {
                            await show(title, { ...row, lastRecordedRetry: retry });
                        }
                    }
                }
                if (action === "compact" && await dialogs.ConfirmAsync({title, body:"Request compaction only if idle and at threshold? This may incur model charges."})) {
                    const result = await run([...inspect, "--compact-if-needed"]);
                    if (!result.compactionID) {
                        await show(title, "Skipped. Check context, activity and pending requests.");
                    } else {
                        const server = ctx.GetService("Server");
                        const toast = ctx.GetService("Toast").Show({title, description:"Waiting to start", persistent:true});
                        try {
                            const url = "/api/session/" + encodeURIComponent(id) + "/message/" + encodeURIComponent(result.compactionID);
                            for (let attempt = 0; attempt < 120; attempt++) {
                                if (!local() || sessions.Routed()?.id !== id) return null;
                                const response = await server.RequestAsync("GET", url, null, {server:"local",directory});
                                if (response.ok && response.json.data?.type === "compaction") {
                                    const entry = response.json.data;
                                    if (entry.status !== "running") {
                                        await show(title, entry.status === "completed" ? "Compaction completed." : "Compaction failed. Open the session to see the error.");
                                        return null;
                                    }
                                    toast.Update({title, description:"Compaction running", persistent:true});
                                } else if (!response.ok && response.status !== 404) {
                                    throw new Error("Could not read compaction progress");
                                }
                                await new Promise(resolve => setTimeout(resolve, 1000));
                            }
                            await show(title, "Compaction is still pending. Its result will appear in the session.");
                        } finally {
                            toast.Dismiss();
                        }
                    }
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
                    const candidates = sessions.Open().filter(item => item.id && item.id !== id && item.directory === directory);
                    const selected = await choose(title, [
                        ...candidates.map(item => ({label:item.title || item.id,value:item.id})),
                        {label:"Enter a session ID",value:"manual"},
                    ]);
                    const baseline = selected === "manual" ? await prompt("Baseline session ID") : selected;
                    if (baseline && /^ses_[a-zA-Z0-9_-]+$/.test(baseline)) await show(title, (await run([...receipt, "--compare", baseline])).delta);
                    else if (baseline) throw new Error("Invalid session ID");
                }
                if (action === "dependencies") {
                    const entry = await prompt("Python, JavaScript or TypeScript file relative to the project");
                    if (entry) await show(title, await run(["dependency-map", "--", entry]));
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
                if (action === "recall") {
                    const query = await prompt("Find shared notes · leave empty for all");
                    if (query == null) return null;
                    const result = await run([...notes, "--recall", ...(query ? ["--query",query] : [])]);
                    const index = await choose("Shared notes · "+result.notes.length,result.notes.map((note,i)=>({label:note.title+" · "+note.text.slice(0,80),value:String(i)})));
                    if (index != null) await show(result.notes[Number(index)].title,result.notes[Number(index)].text+"\n\n"+result.directory+"\n"+result.source);
                }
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
                if (action === "skill") {
                    const name = await prompt("Installed user skill name");
                    if (!name) return null;
                    const mode = await choose(title, [{label:"Review a folder",value:"--from"},{label:"Restore a revision",value:"--rollback"}]);
                    if (!mode) return null;
                    const source = await prompt(mode === "--from" ? "Absolute package directory" : "Revision digest");
                    if (!source) return null;
                    const args = ["skill-review", name, "--package", mode, source];
                    const proposal = await run(args);
                    if (await dialogs.ConfirmAsync({title, body:JSON.stringify(proposal.changes,null,2) + "\nReplace the entire skill with this revision?"}))
                        await show(title, await run([...args,"--approve",proposal.digest]));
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
                if (action === "permissions") {
                    const { sessions: [root] } = await run(inspect);
                    if (!root.projectID) throw new Error("No saved permission scope for this session.");
                    const server = ctx.GetService("Server");
                    const response = await server.RequestAsync("GET", "/api/permission/saved?projectID=" + encodeURIComponent(root.projectID), null, {server:"local",directory});
                    if (!response.ok) throw new Error("Could not read saved permissions.");
                    const policy = root.savedApprovalPolicy;
                    const grants = response.json.data.map(({action,resource,time}) => {
                        const age = Math.min(policy?.globalMs ?? Infinity, policy?.actionMs["*"] ?? Infinity, policy?.actionMs[action] ?? Infinity);
                        return {action,resource,expiresAt:Number.isFinite(age) ? new Date(time.updated + age).toISOString() : null};
                    });
                    await show(title, {policy,grants});
                }
                if (action === "diagnostics") {
                    const report = {
                        activity: await run([...inspect,"--sanitize"]),
                        readiness: await run([...readiness,"--sanitize"]),
                        accounts: await run(["auth","list","--sanitize"]),
                        receipt: await run([...receipt,"--sanitize"]),
                    };
                    const body = JSON.stringify(report,null,2);
                    if (await dialogs.ConfirmAsync({title,body,confirmLabel:"Copy report"})) ctx.GetService("System").CopyText(body);
                }
            } catch {
                await show("Review unavailable", "Check the local service and selected project. If a submission was interrupted, inspect the session before retrying.");
            }
            return null;
    };
    ctx.AddCommand({
        id: "review", title: "Review session and evidence", section: "session", requiresSession: true,
        keywords: Object.values(actions).join(" "), enabled: local,
        run: () => review(),
    });
    return async (action) => {
        if (!local()) return show("Local session required", "Open a project on This computer to review skills or notes.");
        return review(action);
    };
};
