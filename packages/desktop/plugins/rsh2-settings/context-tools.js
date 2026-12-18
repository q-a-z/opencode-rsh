const ui = require("@opencode/ui");
const { field: labeledField } = require("./labeled-field.js");

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Layout = ctx.GetService("Layout");
    const Workspace = ctx.GetService("Workspace");
    const Images = ctx.GetService("Images");
    const filter = ctx.CreateEditor("");
    const I18n = ctx.GetService("I18n");
    const folder = ctx.CreateEditor("");
    const symbol = ctx.CreateEditor("");
    let context = {};
    let code = {};
    let diagram;
    filter.Changed.Connect(() => { code.page = 0; codePanel.Refresh(); });

    async function read(server, sessionId, resource, path = "") {
        const pending = { server, sessionId, page: 0 };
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
        mobile: { title: "Context controls", order: 62, kind: "menu", icon: "status" },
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
        mobile: { title: "Code Map", order: 63, kind: "menu", icon: "code" },
        render(view, props) {
            const sid = props.sessionId;
            const key = server();
            if (!sid) return null;
            if (code.server !== key || code.sessionId !== sid) {
                code = { server: key, sessionId: sid, ready: true };
                folder.SetText("");
                symbol.SetText("");
                filter.SetText("");
            }
            const state = code;
            const value = state.value;
            const listing = (title, items) => ui.settingsList({ title }, items.map((item) =>
                ui.settingsRow({ id: `${title}-${item.path}-${item.line}`, title: item.label || item.path,
                    description: `${item.path}:${item.line}` }, ui.button({
                        key: `rsh-code-map-open-${title}-${item.path}-${item.line}`, text: "Open",
                        onPress: view.Handler(() => Workspace.OpenFile(sid, item.path, { startLine: item.line, preview: true })),
                    }))));
            const selected = state.selected ?? value?.files[0];
            const incoming = value?.edges.filter((edge) => edge.to === selected) ?? [];
            const outgoing = value?.edges.filter((edge) => edge.from === selected) ?? [];
            const files = value?.files.filter((path) => path.toLowerCase().includes(filter.Text().toLowerCase())) ?? [];
            const index = Math.min(state.page ?? 0, Math.max(0, Math.ceil(files.length / 20) - 1));
            const branch = (edges, incoming) => edges.length ? edges.map((edge, i) => {
                const y = Math.round((i + 1) * 208 / (edges.length + 1));
                return incoming
                    ? `<path d="M25 ${y} L273 104" marker-end="url(#arrow)"/>`
                    : `<path d="M287 104 L535 ${y}" marker-end="url(#arrow)"/>`;
            }).join("") : "";
            if (value && selected && (diagram?.value !== value || diagram?.selected !== selected)) {
                if (diagram?.id) Images.Release(diagram.id);
                const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="208">
                    <defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
                        <path d="M0 0 L6 3 L0 6Z" fill="#91b5e5"/></marker></defs>
                    <g stroke="#91b5e5" fill="none">${branch(incoming, true)}${branch(outgoing, false)}</g>
                    <circle cx="280" cy="104" r="7" fill="#91b5e5"/></svg>`;
                diagram = { value, selected, id: Images.FromSvg(svg) };
            }
            return ui.col({ w: "full", h: "full", gap: 10, pad: 12, scrollY: true }, [
                labeledField({ key: "rsh-code-map-folder", label: "Folder within the workspace", editor: folder, w: "full", maxW: 280 }),
                labeledField({ key: "rsh-code-map-symbol", label: "Symbol", editor: symbol, w: "full", maxW: 280 }),
                ui.button({ key: "rsh-code-map-scan", text: "Scan", variant: "primary", disabled: !state.ready && !value && !state.error,
                    onPress: view.Handler(() => task.spawn(() => read(key, sid, "code-map",
                        `?scope=${Server.EncodeUri(folder.Text().trim())}&symbol=${Server.EncodeUri(symbol.Text().trim())}`))) }),
                state.error ? ui.text(state.error, { wrap: true }) : null,
                !state.ready && !value && !state.error ? ui.text("Indexing workspace…") : null,
                value ? ui.text(`${value.files.length} files · ${value.edges.length} links${value.truncated ? " · File limit reached" : ""}${value.skipped ? ` · ${value.skipped} skipped` : ""}`, { wrap: true }) : null,
                value?.symbol ? listing("Definitions", value.definitions) : null,
                value?.symbol ? listing("Candidate references", value.references) : null,
                value && selected ? ui.col({ w: "full", gap: 8 }, [
                    ui.text(selected, { wrap: true, weight: "semibold" }),
                    diagram?.id ? ui.surface({ key: "code-map-diagram", w: "full", h: 208, image: diagram.id,
                        fit: "fill", label: "Directed dependency graph" }) : null,
                    listing("Imported by", incoming.map((edge) => ({ label: edge.from, path: edge.from, line: edge.line }))),
                    listing("Imports", outgoing.map((edge) => ({ label: edge.to, path: edge.from, line: edge.line }))),
                    labeledField({ key: "code-map-filter", label: "Filter mapped files", editor: filter, w: "full", maxW: 280 }),
                    ui.settingsList({ title: "Files" }, files.slice(index * 20, index * 20 + 20).map((path) =>
                        ui.settingsRow({ id: path, title: path }, ui.row({ gap: 6 }, [
                            ui.button({ text: "Graph", disabled: path === selected, onPress: view.Handler(() => {
                                state.selected = path; codePanel.Refresh();
                            }) }),
                            ui.button({ text: "Open", onPress: view.Handler(() => Workspace.OpenFile(sid, path, { startLine: 1, preview: true })) }),
                        ])))),
                    ui.row({ gap: 6 }, [
                        ui.button({ text: "Previous", disabled: index === 0, onPress: view.Handler(() => {
                            state.page = index - 1; codePanel.Refresh();
                        }) }),
                        ui.button({ text: "Next", disabled: (index + 1) * 20 >= files.length, onPress: view.Handler(() => {
                            state.page = index + 1; codePanel.Refresh();
                        }) }),
                    ]),
                ]) : null,
            ]);
        },
    });

    for (const [id, title, panel] of [
        ["rsh.context-control", "RSH: Context controls", "context-controls"],
        ["rsh.code-map", "RSH: Code Map", "code-map"],
    ]) ctx.AddCommand({ id, title, requiresSession: true, run: () => Layout.OpenPanel(panel) });
};
