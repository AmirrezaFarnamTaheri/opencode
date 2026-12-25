const ui = require("@opencode/ui");

module.exports = function register(ctx) {
    const server = ctx.GetService("Server");
    const servers = ctx.GetService("Servers");
    const sessions = ctx.GetService("Sessions");
    const scope = () => ({
        server: servers.Endpoint()?.key,
        directory: sessions.Routed()?.directory,
    });
    let state;
    async function refresh() {
        const target = scope();
        const key = JSON.stringify(target);
        const loading = { key, loading: true };
        state = loading;
        page.Refresh();
        try {
            const response = await server.RequestAsync("GET", "/api/permission/saved?includeInactive=true", null, target);
            if (!response.ok) throw new Error("Permission grants could not be loaded.");
            if (state === loading) state = { key, report: response.json };
        } catch {
            if (state === loading) state = { key, error: "Permission grants could not be loaded." };
        }
        page.Refresh();
    }
    const page = ctx.AddSettingsPage({
        id: "permission-grants",
        title: "Permission grants",
        icon: "info",
        entries: [{ id: "permission-grants", title: "Permission grants", keywords: "saved approvals permission expiry" }],
        render: () => {
            const current = scope();
            const matching = state?.key === JSON.stringify(current) ? state : undefined;
            const report = matching?.report;
            const rows = [
                ui.text(current.directory || "Server default project"),
                ui.button({ key: "load-grants", text: matching?.loading ? "Loading…" : "Refresh grants", onPress: refresh }),
            ];
            if (matching?.error) rows.push(ui.text(matching.error));
            if (report) {
                const { globalMs, actionMs } = report.policy;
                const ageText = (ms) => ms === 0 ? "Reuse disabled" : ms == null ? "No expiry" : ms + " ms";
                rows.push(ui.text("Default policy · " + ageText(globalMs)));
                for (const [action, age] of Object.entries(actionMs)) rows.push(ui.text(action + " · " + ageText(age)));
                if (!report.data.length) rows.push(ui.text("No saved grants in this project."));
                for (const grant of report.data) {
                    const age = Math.min(globalMs ?? Infinity, actionMs["*"] ?? Infinity, actionMs[grant.action] ?? Infinity);
                    const expires = grant.time.updated + age;
                    const detail = age === 0 ? "Reuse disabled" : !Number.isFinite(expires) ? "No expiry" :
                        (expires <= Date.now() ? "Expired · " : "Expires · ") + new Date(expires).toLocaleString();
                    rows.push(ui.col({key:grant.id,gap:4}, [ui.text(grant.action + " · " + grant.resource), ui.text(detail)]));
                }
            }
            return ui.col({key:"permission-grants",w:"full",gap:12},rows);
        },
    });
};
