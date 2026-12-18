const ui = require("@opencode/ui");

function contextRows(context) {
    if (!context) return [];
    const categories = [...(context.categories ?? [])].sort((a, b) => b.tokens - a.tokens);
    return [
        ui.text("Context breakdown · estimated tokens", { weight: "semibold", wrap: true }),
        ...categories.map((part) => ui.text(`${part.label} · ${part.tokens}`, { wrap: true })),
        ...((context.largest ?? []).map((part) => ui.text(`${part.kind} · ${part.label} · ${part.tokens}`, { wrap: true, color: "text-weak" }))),
        context.media ? ui.text(`Media attachments: ${context.media}`) : null,
    ];
}

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Sessions = ctx.GetService("Sessions");
    const Layout = ctx.GetService("Layout");
    let state = null;
    let expanded = {};

    async function load(server, sessionId) {
        const request = { server, sessionId, tag: "loading" };
        state = request;
        panel.Refresh();
        const path = `/api/experimental/session/${Server.EncodeUri(sessionId)}/trajectory`;
        const result = await Server.RequestAsync("GET", path, undefined, { server });
        if (state !== request) return;
        state = result.ok && Array.isArray(result.json?.data)
            ? { ...request, tag: "ready", rows: result.json.data }
            : { ...request, tag: "error", error: result.error || `HTTP ${result.status}` };
        panel.Refresh();
    }

    const panel = ctx.AddPanel({
        id: "trajectory",
        title: "Trajectory",
        icon: "status",
        description: "Model calls for this session",
        mobile: { title: "Trajectory", order: 64, kind: "menu", icon: "status" },
        render(view, props) {
            const server = Servers.Current() || "local";
            const sessionId = props.sessionId;
            if (!sessionId) return null;
            if (!state || state.server !== server || state.sessionId !== sessionId) {
                state = { server, sessionId, tag: "loading" };
                expanded = {};
                task.spawn(() => load(server, sessionId));
            }
            const snapshot = state;
            const rows = snapshot.tag === "ready" ? snapshot.rows : [];
            const header = ui.row({ w: "full", gap: 8, justify: "between", align: "center" }, [
                ui.text(snapshot.tag === "ready" ? `${rows.length} model calls` : "Trajectory", { weight: "semibold" }),
                ui.button({ key: "rsh-trajectory-refresh", text: "Refresh", onPress: view.Handler(() => task.spawn(() => load(server, sessionId))) }),
            ]);
            if (!rows.length) return ui.col({ w: "full", pad: 12, gap: 12 }, [header,
                ui.text(snapshot.tag === "loading" ? "Loading trajectory…" : snapshot.error || "No model calls recorded for this session.", { wrap: true }),
            ]);
            const items = rows.map((item) => {
                const usage = item.tokens;
                const detail = `${new Date(item.time).toISOString()} · ${item.kind || "step"} · ${item.status} · ${item.durationMs} ms`;
                return ui.col({ key: item.id, w: "full", gap: 6 }, [
                    ui.settingsRow({ id: item.id, title: `${item.providerID}/${item.modelID}`, description: detail },
                        ui.button({ key: `rsh-trajectory-details-${item.id}`, text: expanded[item.id] ? "Hide" : "Details",
                            onPress: view.Handler(() => { expanded[item.id] = !expanded[item.id]; panel.Refresh(); }) })),
                    expanded[item.id] ? ui.col({ w: "full", gap: 4, px: 12, pb: 8 }, [
                        ui.text(`Provider usage · Input ${usage.input} · Output ${usage.output} · Cache read ${usage.cache.read} · Cache write ${usage.cache.write} · Reasoning ${usage.reasoning}`, { wrap: true }),
                        ui.col({ w: "full", gap: 2 }, contextRows(item.context)),
                        ui.text(`Messages: ${item.messages.join(", ")}`, { wrap: true, color: "text-weak" }),
                        ui.text(`Tools: ${item.tools.join(", ")}`, { wrap: true, color: "text-weak" }),
                    ]) : null,
                ]);
            });
            return ui.col({ w: "full", h: "full", pad: 12, gap: 8 }, [header,
                ui.col({ key: "rsh-trajectory-scroll", w: "full", grow: 1, minH: 0, shrink: true, scrollY: true },
                    [ui.settingsList({ title: "Calls" }, items)]),
            ]);
        },
    });
    ctx.AddCommand({ id: "rsh.trajectory", title: "RSH: Trajectory", requiresSession: true,
        run: () => { if (Sessions.Routed()) Layout.OpenPanel("trajectory"); } });
};
