const ui = require("@opencode/ui");

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Layout = ctx.GetService("Layout");
    const Workspace = ctx.GetService("Workspace");
    const I18n = ctx.GetService("I18n");
    const folder = ctx.CreateEditor("");
    const symbol = ctx.CreateEditor("");
    let context = {};
    let code = {};

    async function read(server, sessionId, resource, path = "") {
        const pending = { server, sessionId };
        const target = resource === "context-report" ? contextPanel : codePanel;
        if (resource === "context-report") context = pending;
        else code = pending;
        target.Refresh();
        const result = await Server.RequestAsync("GET",
            `/api/experimental/session/${Server.EncodeUri(sessionId)}/${resource}${path}`, undefined, { server });
        if ((resource === "context-report" ? context : code) !== pending) return;
        if (result.ok) pending.value = result.json;
        else pending.error = result.json?.message || result.error || `HTTP ${result.status}`;
        target.Refresh();
    }

    const server = () => Servers.Current() || "local";
    const contextPanel = ctx.AddPanel({
        id: "context-controls",
        title: "Context controls",
        icon: "status",
        render(view, props) {
            const sid = props.sessionId;
            const key = server();
            if (!sid) return null;
            if (context.server !== key || context.sessionId !== sid) {
                context = { server: key, sessionId: sid };
                task.spawn(() => read(key, sid, "context-report"));
            }
            const value = context.value;
            return ui.col({ w: "full", h: "full", gap: 10, pad: 12, scrollY: true }, [
                context.error ? ui.text(context.error, { wrap: true }) : null,
                !value && !context.error ? ui.text("Loading context…") : null,
                value && !value.usage ? ui.text("No recorded model step for this session.", { wrap: true }) : null,
                value?.usage ? ui.settingsList({ title: "Last recorded model step" }, [
                    ui.text(value.model || "Model unavailable", { wrap: true }),
                    ui.text(value.capacity ? `Context capacity ${I18n.Number(value.capacity)}` : "Context capacity unavailable"),
                    ui.text(`Input ${I18n.Number(value.usage.input)} · Output ${I18n.Number(value.usage.output)} · Read cache ${I18n.Number(value.usage.cache.read)} · Write cache ${I18n.Number(value.usage.cache.write)}`,
                        { wrap: true }),
                    ...(value.estimate?.categories ?? []).map((part) =>
                        ui.text(`${part.label} · ${I18n.Number(part.tokens)} estimated tokens`, { wrap: true })),
                ]) : null,
                ui.row({ gap: 8, wrap: true }, [
                    ui.button({ key: "rsh-context-refresh", text: "Refresh",
                        onPress: view.Handler(() => task.spawn(() => read(key, sid, "context-report"))) }),
                    ui.button({ text: "Trajectory", onPress: view.Handler(() => Layout.OpenPanel("trajectory")) }),
                    ui.button({ text: "Token Saver", onPress: view.Handler(() => Layout.OpenSettings("rsh-token-saver")) }),
                ]),
            ]);
        },
    });

    const codePanel = ctx.AddPanel({
        id: "code-map",
        title: "Code Map",
        icon: "code",
        render(view, props) {
            const sid = props.sessionId;
            const key = server();
            if (!sid) return null;
            if (code.server !== key || code.sessionId !== sid) {
                code = { server: key, sessionId: sid, ready: true };
                folder.SetText("");
                symbol.SetText("");
            }
            const state = code;
            const value = state.value;
            const listing = (title, items) => ui.settingsList({ title }, items.slice(0, 100).map((item) =>
                ui.settingsRow({ id: `${title}-${item.path}-${item.line}`, title: item.label || item.path,
                    description: `${item.path}:${item.line}` }, ui.button({
                        key: `rsh-code-map-open-${title}-${item.path}-${item.line}`, text: "Open",
                        onPress: view.Handler(() => Workspace.OpenFile(sid, item.path, { startLine: item.line, preview: true })),
                    }))));
            return ui.col({ w: "full", h: "full", gap: 10, pad: 12, scrollY: true }, [
                ui.field({ key: "rsh-code-map-folder", label: "Folder within the workspace", editor: folder }),
                ui.field({ key: "rsh-code-map-symbol", label: "Symbol", editor: symbol }),
                ui.button({ key: "rsh-code-map-scan", text: "Scan", variant: "primary", disabled: !state.ready && !value && !state.error,
                    onPress: view.Handler(() => task.spawn(() => read(key, sid, "code-map",
                        `?scope=${Server.EncodeUri(folder.Text().trim())}&symbol=${Server.EncodeUri(symbol.Text().trim())}`))) }),
                state.error ? ui.text(state.error, { wrap: true }) : null,
                !state.ready && !value && !state.error ? ui.text("Indexing workspace…") : null,
                value ? ui.text(`${value.files.length} files · ${value.edges.length} links${value.truncated ? " · File limit reached" : ""}${value.skipped ? ` · ${value.skipped} skipped` : ""}`, { wrap: true }) : null,
                value?.symbol ? listing("Definitions", value.definitions) : null,
                value?.symbol ? listing("Candidate references", value.references) : null,
                value?.edges.length ? listing("Imports", value.edges.map((edge) => ({
                    label: `${edge.from} → ${edge.to}`, path: edge.from, line: edge.line,
                }))) : null,
                value?.files.length ? listing("Files", value.files.map((path) => ({ path, line: 1 }))) : null,
            ]);
        },
    });

    for (const [id, title, panel] of [
        ["rsh.context-control", "RSH: Context controls", "context-controls"],
        ["rsh.code-map", "RSH: Code Map", "code-map"],
    ]) ctx.AddCommand({ id, title, requiresSession: true, run: () => Layout.OpenPanel(panel) });
};
