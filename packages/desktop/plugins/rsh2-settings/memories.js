const ui = require("@opencode/ui");

const base = "/api/experimental/rsh/memory";
const kinds = ["fact", "entity", "decision", "preference"];
const scopeOptions = [{ value: "all", label: "All memories" }, { value: "global", label: "Global" }];
const modelKey = ({ providerID, id }) => `${providerID}/${id}`;
const modelRef = ({ providerID, id }) => ({ providerID, modelID: id });
const caption = (node) => node.text.length > 72 ? node.text.slice(0, 71) + "…" : node.text;

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const Sessions = ctx.GetService("Sessions");
    const Images = ctx.GetService("Images");
    const search = ctx.CreateEditor("");
    const editor = ctx.CreateEditor("");
    let graph = {};
    let configuration = {};
    let dreaming = {};
    let sprite = null;
    const active = () => Servers.Current() || "local";

    async function request(server, method, path, body) {
        const response = await Server.RequestAsync(method, path, body, { server });
        if (!response.ok) throw new Error(response.json?.message || response.error || `HTTP ${response.status}`);
        return response.json;
    }

    async function projects(server) {
        const result = await request(server, "GET", "/api/project?archived=true").catch(() => null);
        return (result?.data ?? []).filter((p) => p.id !== "global").map((p) =>
            ({ value: p.id, label: p.name || p.canonical || p.id }));
    }

    function query(scope, text, offset) {
        const parts = [];
        if (scope === "all") parts.push("scope=all");
        else if (scope && scope !== "global") parts.push(`projectID=${Server.EncodeUri(scope)}`);
        if (text) parts.push(`text=${Server.EncodeUri(text)}`);
        if (offset) parts.push(`offset=${offset}`);
        return parts.length ? "?" + parts.join("&") : "";
    }

    function button(view, key, text, fn, disabled = false, variant) {
        return ui.button({ key, text, disabled, variant, onPress: view.Handler(fn) });
    }

    function select(view, key, label, value, options, apply, disabled = false) {
        return ui.select({ key, label, value, options, disabled, onChange: view.Handler((event) => {
            if (typeof event?.value === "string" && event.value !== value) apply(event.value);
        }) });
    }

    async function loadGraph(server, scope, text = "") {
        const pending = { server, scope, text, busy: true, options: graph.options, mode: graph.mode || "graph" };
        graph = pending;
        graphPage.Refresh();
        try {
            pending.data = await request(server, "GET", base + query(scope, text));
            if (!pending.options) pending.options = [...scopeOptions, ...(await projects(server))];
        } catch (error) {
            pending.error = error.message;
        } finally {
            pending.busy = false;
            if (graph === pending) graphPage.Refresh();
        }
    }

    async function changeGraph(action, node) {
        const view = graph;
        if (view.busy || !Server.CanWrite() || view.server !== active()) return;
        const destructive = action?.type === "delete" || action === null;
        if (destructive) {
            const confirm = await Dialog.ConfirmAsync({
                title: action ? "Delete this memory?" : "Clear the selected memory scope?",
                body: action ? "Delete the memory and its links?" : "Delete memories and Dreaming results in the selected scope?",
                confirmLabel: action ? "Delete memory" : "Clear memory", destructive: true,
            });
            if (!confirm || graph !== view || view.busy || view.server !== active() || !Server.CanWrite()) return;
        }
        view.busy = true;
        view.error = null;
        graphPage.Refresh();
        try {
            const scope = node?.scope?.replace(/^project:/, "") || (view.scope === "all" ? "global" : view.scope);
            if (action) await request(view.server, "POST", base + query(scope), action);
            else await request(view.server, "POST", base + "/clear" + query(view.scope));
            if (graph === view) await loadGraph(view.server, view.scope, view.text);
        } catch (error) {
            view.error = error.message;
        } finally {
            view.busy = false;
            graphPage.Refresh();
        }
    }

    function plot(view, state, nodes, edges) {
        const entries = nodes.slice(0, 40);
        if (!entries.length) return null;
        const width = 620;
        const height = 300;
        if (sprite?.entries !== nodes || sprite?.relation !== state.relation) {
            if (sprite?.id) Images.Release(sprite.id);
            const points = new Map(entries.map((node, i) => {
                const angle = 2 * Math.PI * i / entries.length - Math.PI / 2;
                return [node.id, { x: Math.round(width / 2 + 232 * Math.cos(angle)),
                    y: Math.round(height / 2 + 107 * Math.sin(angle)) }];
            }));
            const lines = edges.flatMap((edge) => {
                const a = points.get(edge.from);
                const b = points.get(edge.to);
                return a && b ? [`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${edge.computed ? "#8291af" : "#91b5e5"}" opacity="0.6"/>`] : [];
            });
            const id = Images.FromSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${lines.join("")}</svg>`);
            sprite = { entries: nodes, relation: state.relation, points, id };
        }
        return ui.box({ key: "rsh-memory-graph-surface", w: width, h: height, clip: true, fill: "bg-weak" }, [
            sprite.id ? ui.image({ image: sprite.id, w: width, h: height, pin: { top: 0, left: 0 } }) : null,
            ...entries.map((node) => {
                const point = sprite.points.get(node.id);
                return ui.box({ key: `plot-${node.id}`, pin: { top: point.y - 14, left: point.x - 16 } }, [
                    ui.iconButton({
                        key: `rsh-memory-graph-${node.id}`, icon: node.pinned ? "pin" : "status",
                        label: caption(node), help: caption(node), w: 32, h: 28,
                        variant: state.selected === node.id ? "outline" : "ghost",
                        onPress: view.Handler(() => { state.selected = node.id; graphPage.Refresh(); }),
                    }),
                ]);
            }),
        ]);
    }

    function begin(state, type, node) {
        editor.SetText(type === "edit" ? node.text : "");
        state.form = { type, node, kind: node?.kind ?? "fact" };
        graphPage.Refresh();
    }

    function graphEditor(view, state, disabled) {
        const form = state.form;
        if (!form) return null;
        const others = state.data.nodes.filter((node) =>
            node.id !== form.node?.id && (node.scope ?? "global") === (form.node?.scope ?? "global"));
        return ui.col({ w: "full", gap: 8 }, [
            form.type === "link" ? select(view, "rsh-memory-link-to", "Link to", form.to ?? "",
                [{ value: "", label: "Choose a memory" }, ...others.map((n) => ({ value: n.id, label: caption(n) }))],
                (to) => { form.to = to; graphPage.Refresh(); }) : select(view, "rsh-memory-kind", "Kind", form.kind,
                kinds.map((kind) => ({ value: kind, label: kind })), (kind) => { form.kind = kind; graphPage.Refresh(); }),
            ui.field({ key: "rsh-memory-text", label: form.type === "link" ? "Relationship" : "Memory",
                editor, multiline: form.type !== "link", w: "full", disabled }),
            ui.row({ gap: 8 }, [
                button(view, "rsh-memory-save", "Save", () => {
                    const value = editor.Text().trim();
                    if (!value || (form.type === "link" && !form.to)) {
                        state.error = "Enter the memory or choose a memory and name the relationship.";
                        graphPage.Refresh();
                        return;
                    }
                    const body = form.type === "link" ? { type: "link", from: form.node.id, to: form.to, relation: value }
                        : { type: form.type, ...(form.node ? { id: form.node.id } : {}), kind: form.kind, text: value };
                    task.spawn(() => changeGraph(body, form.node));
                }, disabled, "primary"),
                button(view, "rsh-memory-cancel", "Cancel", () => { state.form = null; graphPage.Refresh(); }),
            ]),
        ]);
    }

    const graphPage = ctx.AddSettingsPage({
        id: "rsh-memory-graph", title: "Graph Memories",
        entries: [{ id: "memory-graph", title: "Graph Memories" }],
        render(view) {
            const server = active();
            if (graph.server !== server) {
                graph = { server, busy: true };
                search.SetText("");
                task.spawn(() => loadGraph(server, "all"));
            }
            const state = graph;
            const scope = state.scope || "all";
            const disabled = !Server.CanWrite() || state.busy;
            const data = state.data;
            const selected = data?.nodes.find((n) => n.id === state.selected);
            const filter = state.relation || "";
            const edges = filter ? data.edges.filter((edge) => edge.relation === filter) : data?.edges;
            const shown = state.limit || 25;
            return ui.col({ w: "full", gap: 10 }, [
                ui.row({ gap: 8, wrap: true }, [
                    select(view, "rsh-memory-project", "Scope", scope, state.options ?? scopeOptions,
                        (next) => task.spawn(() => loadGraph(server, next))),
                    button(view, "rsh-memory-refresh", "Refresh", () => task.spawn(() => loadGraph(server, scope, state.text))),
                    data ? button(view, "rsh-memory-new", "Add memory", () => begin(state, "add"), disabled, "primary") : null,
                    data ? button(view, "rsh-memory-clear-scope", "Clear scope", () => task.spawn(() => changeGraph(null)), disabled) : null,
                ]),
                ui.row({ w: "full", gap: 8 }, [
                    ui.field({ key: "rsh-memory-search", label: "Find memories", editor, grow: 1 }),
                    button(view, "rsh-memory-search-submit", "Search", () => task.spawn(() => loadGraph(server, scope, search.Text().trim()))),
                ]),
                state.error ? ui.text(state.error, { wrap: true }) : (!data ? ui.text("Loading memories…") : null),
                data && !data.nodes.length ? ui.text("No memories found.") : null,
                data?.nodes.length ? ui.row({ gap: 8 }, [
                    select(view, "rsh-memory-view", "View", state.mode, [{ value: "graph", label: "Graph" }, { value: "list", label: "List" }],
                        (value) => { state.mode = value; graphPage.Refresh(); }),
                    select(view, "rsh-memory-relation", "Relationships", filter,
                        [{ value: "", label: "All" }, ...Array.from(new Set(data.edges.map((edge) => edge.relation)), (value) => ({ value, label: value }))],
                        (value) => { state.relation = value; graphPage.Refresh(); }),
                ]) : null,
                data && state.mode === "graph" ? plot(view, state, data.nodes, edges) : null,
                graphEditor(view, state, disabled),
                selected ? ui.settingsList({ title: "Selected memory" }, [
                    ui.text(selected.text, { wrap: true, selectable: true }),
                    ui.text(`${selected.kind ?? "fact"} · ${selected.scope ?? "global"}`),
                    ui.row({ gap: 8, wrap: true }, [
                        button(view, "rsh-memory-edit", "Edit", () => begin(state, "edit", selected), disabled),
                        button(view, "rsh-memory-link", "Link", () => begin(state, "link", selected), disabled),
                        button(view, "rsh-memory-pin", selected.pinned ? "Unpin" : "Pin",
                            () => task.spawn(() => changeGraph({ type: "pin", id: selected.id, pinned: !selected.pinned }, selected)), disabled),
                        button(view, "rsh-memory-delete", "Delete",
                            () => task.spawn(() => changeGraph({ type: "delete", id: selected.id }, selected)), disabled, "danger"),
                    ]),
                    ...(edges ?? []).filter((edge) => edge.from === selected.id || edge.to === selected.id).map((edge) => {
                        const other = data.nodes.find((n) => n.id === (edge.from === selected.id ? edge.to : edge.from));
                        return ui.settingsRow({ id: `${edge.from}-${edge.to}-${edge.relation}`, title: edge.relation, description: other ? caption(other) : "" },
                            edge.computed ? undefined : button(view, `unlink-${edge.from}-${edge.to}-${edge.relation}`, "Unlink",
                                () => task.spawn(() => changeGraph({ type: "unlink", from: edge.from, to: edge.to, relation: edge.relation }, selected)), disabled));
                    }),
                ]) : null,
                data?.nodes.length ? ui.settingsList({ title: "Memories" }, data.nodes.slice(0, shown).map((node) =>
                    ui.settingsRow({ id: node.id, title: caption(node), description: node.scope ?? "global" }, button(view,
                        `rsh-memory-open-${node.id}`, "Open", () => { state.selected = node.id; graphPage.Refresh(); })))) : null,
                data?.nodes.length > shown ? button(view, "rsh-memory-more", "Show more", () => {
                    state.limit = shown + 25; graphPage.Refresh();
                }) : null,
            ]);
        },
    });

    const numbers = [
        ["extractionEveryTurns", "Extract every N turns", 1, 10],
        ["extractionTimeoutSeconds", "Extraction timeout in seconds", 5, 180],
        ["extractionInputChars", "Extraction input characters", 1000, 32000],
        ["graphDepth", "Graph depth", 0, 3],
        ["recallLimit", "Maximum recalled memories", 1, 20],
        ["recallTokens", "Recall token budget", 64, 2000],
    ];
    const numberEditors = Object.fromEntries(numbers.map(([field]) => [field, ctx.CreateEditor("")]));
    const embeddingProvider = ctx.CreateEditor("");
    const embeddingModel = ctx.CreateEditor("");
    const extractionProvider = ctx.CreateEditor("");
    const extractionModel = ctx.CreateEditor("");
    const choices = (values) => values.map(([value, label]) => ({ value, label }));

    async function readSettings(server, sessionId) {
        const pending = { server, sessionId, busy: true };
        configuration = pending;
        settingsPage.Refresh();
        try {
            const [settings, status] = await Promise.all([
                request(server, "GET", base + "/settings"), request(server, "GET", base + "/status"),
            ]);
            pending.value = settings;
            pending.status = status;
            pending.embedding = settings.embedding.mode;
            pending.extraction = settings.extraction.mode;
            pending.recall = settings.recall;
            if (configuration !== pending) return;
            for (const [field] of numbers) numberEditors[field].SetText(String(settings[field]));
            embeddingProvider.SetText(settings.embedding.model?.providerID ?? "");
            embeddingModel.SetText(settings.embedding.model?.modelID ?? "");
            extractionProvider.SetText(settings.extraction.model?.providerID ?? "");
            extractionModel.SetText(settings.extraction.model?.modelID ?? "");
            if (sessionId) {
                const id = Server.EncodeUri(sessionId);
                [pending.policy, pending.recalled] = await Promise.all([
                    request(server, "GET", base + "/policy/" + id),
                    request(server, "GET", base + "/recalled/" + id),
                ]);
            }
        } catch (error) {
            pending.error = error.message;
        } finally {
            pending.busy = false;
            if (configuration === pending) settingsPage.Refresh();
        }
    }

    async function settingsAction(path, method, value, refresh = true) {
        const state = configuration;
        if (state.busy || state.server !== active() || !Server.CanWrite()) return;
        state.busy = true;
        state.error = null;
        settingsPage.Refresh();
        try {
            const result = await request(state.server, method, base + path, value);
            if (configuration !== state) return;
            if (refresh) await readSettings(state.server, state.sessionId);
            else state.status = result;
        } catch (error) {
            state.error = error.message;
        } finally {
            state.busy = false;
            settingsPage.Refresh();
        }
    }

    function saveSettings(state) {
        const next = { ...state.value, recall: state.recall };
        for (const [field, label, min, max] of numbers) {
            const text = numberEditors[field].Text().trim();
            const value = Number(text);
            if (!text || !Number.isInteger(value) || value < min || value > max) {
                state.error = `${label} must be an integer from ${min} to ${max}.`;
                settingsPage.Refresh();
                return;
            }
            next[field] = value;
        }
        next.embedding = state.embedding === "external"
            ? { mode: "external", model: { providerID: embeddingProvider.Text().trim(), modelID: embeddingModel.Text().trim() } }
            : { mode: state.embedding };
        next.extraction = state.extraction === "external"
            ? { mode: "external", model: { providerID: extractionProvider.Text().trim(), modelID: extractionModel.Text().trim() } }
            : { mode: state.extraction };
        task.spawn(() => settingsAction("/settings", "PUT", next));
    }

    const settingsPage = ctx.AddSettingsPage({
        id: "rsh-memory-settings", title: "Memory Settings",
        entries: [{ id: "memory-configuration", title: "Graph Memory Settings" }],
        render(view) {
            const server = active();
            const sessionId = Sessions.Routed()?.id;
            if (configuration.server !== server || configuration.sessionId !== sessionId) {
                configuration = { server, sessionId, busy: true };
                task.spawn(() => readSettings(server, sessionId));
            }
            const state = configuration;
            const disabled = state.busy || !Server.CanWrite();
            const field = (key, label, editor) => ui.field({ key, label, editor, disabled, w: "full" });
            const update = (key, value) => { state[key] = value; settingsPage.Refresh(); };
            return ui.col({ w: "full", gap: 12 }, [
                state.error ? ui.text(state.error, { wrap: true }) : null,
                !state.value ? button(view, "rsh-memory-settings-refresh", state.busy ? "Loading…" : "Retry",
                    () => task.spawn(() => readSettings(server, sessionId)), state.busy) : ui.settingsList({ title: "Graph Memory Settings" }, [
                    ui.settingsRow({ id: "memory-embedding", title: "Embeddings" },
                        select(view, "rsh-memory-embedding", "Embeddings", state.embedding,
                            choices([["onnx", "Local ONNX"], ["external", "External model"]]), (value) => update("embedding", value), disabled)),
                    state.embedding === "external" ? field("rsh-embedding-provider", "Embedding provider ID", embeddingProvider) : null,
                    state.embedding === "external" ? field("rsh-embedding-model", "Embedding model ID", embeddingModel) : null,
                    ui.settingsRow({ id: "memory-extraction", title: "Extraction" },
                        select(view, "rsh-memory-extraction", "Extraction", state.extraction,
                            choices([["off", "Off"], ["session", "Session model"], ["external", "External model"]]), (value) => update("extraction", value), disabled)),
                    state.extraction === "external" ? field("rsh-extraction-provider", "Extraction provider ID", extractionProvider) : null,
                    state.extraction === "external" ? field("rsh-extraction-model", "Extraction model ID", extractionModel) : null,
                    ...numbers.map(([key, label]) => ui.settingsRow({ id: key, title: label }, field(`rsh-memory-${key}`, label, numberEditors[key]))),
                    ui.settingsRow({ id: "recall", title: "Recall relevant memories" },
                        button(view, "rsh-memory-recall-toggle", state.recall ? "On" : "Off", () => update("recall", !state.recall), disabled)),
                    button(view, "rsh-memory-settings-save", "Save settings", () => saveSettings(state), disabled, "primary"),
                ]),
                state.status ? ui.settingsList({ title: "Maintenance" }, [
                    ui.text(`${state.status.nodes} memories · ${state.status.indexed} indexed · ${state.status.queued} queued · ${state.status.failed} failed`),
                    state.status.lastError || state.status.indexError
                        ? ui.text(state.status.indexError || state.status.lastError, { wrap: true }) : null,
                    ui.row({ gap: 8, wrap: true }, choices([["test", "Test embeddings"], ["retry", "Retry failed jobs"], ["reindex", "Reindex"]])
                        .map(({ value, label }) => button(view, `rsh-memory-${value}`, label,
                            () => task.spawn(() => settingsAction("/maintenance", "POST", { action: value }, false)), disabled))),
                ]) : null,
                state.policy ? ui.settingsList({ title: "Current session" }, [
                    ...choices([["read", "Read memories"], ["write", "Write memories"]]).map(({ value, label }) =>
                        ui.settingsRow({ id: value, title: label }, button(view, `rsh-memory-policy-${value}`, state.policy[value] ? "On" : "Off",
                            () => task.spawn(() => settingsAction("/policy/" + Server.EncodeUri(sessionId), "PUT",
                                { ...state.policy, [value]: !state.policy[value] })), disabled))),
                    ...(state.recalled ?? []).map((item) => ui.text(item.text, { wrap: true, selectable: true })),
                ]) : null,
            ]);
        },
    });

    const interval = ctx.CreateEditor("");
    const dream = base + "/dreaming";
    async function loadDream(server, scope, offset = 0, action) {
        const former = dreaming;
        const pending = { server, scope, offset, busy: true, projects: former.projects, models: former.models };
        dreaming = pending;
        dreamPage.Refresh();
        try {
            if (action) await request(server, "POST", dream + query(scope), action);
            [pending.status, pending.rows] = await Promise.all([
                request(server, "GET", dream + query(scope)),
                request(server, "GET", dream + "/review" + query(scope, undefined, offset)),
            ]);
            if (!pending.projects) pending.projects = await projects(server);
            if (!pending.models) pending.models = (await request(server, "GET", "/api/model").catch(() => null))?.data ?? [];
            const settings = pending.status.settings;
            pending.enabled = settings.enabled;
            pending.model = settings.model;
            if (dreaming === pending) interval.SetText(String(settings.intervalMinutes));
        } catch (error) {
            pending.error = error.message;
            if (former.server === server && former.scope === scope) {
                pending.status = former.status;
                pending.rows = former.rows;
                pending.enabled = former.enabled;
                pending.model = former.model;
            }
        } finally {
            pending.busy = false;
            if (dreaming === pending) dreamPage.Refresh();
        }
    }

    const dreamPage = ctx.AddSettingsPage({
        id: "rsh-memory-dreaming", title: "Dreaming",
        entries: [{ id: "dreaming-settings", title: "Dreaming schedule and review" }],
        render(view) {
            const server = active();
            if (dreaming.server !== server) {
                dreaming = { server, scope: "global", busy: true };
                task.spawn(() => loadDream(server, "global"));
            }
            const state = dreaming;
            const status = state.status;
            const disabled = state.busy || !Server.CanWrite();
            const refresh = (offset = state.offset ?? 0) => task.spawn(() => loadDream(server, state.scope, offset));
            const action = (body) => {
                if (dreaming === state && !disabled && Server.CanWrite()) task.spawn(() => loadDream(server, state.scope, state.offset, body));
            };
            const selected = state.model ? `${state.model.providerID}/${state.model.modelID}` : "";
            const modelOptions = new Map((state.models ?? []).map((model) => [modelKey(model), model]));
            if (state.model && !modelOptions.has(selected)) modelOptions.set(selected, { providerID: state.model.providerID, id: state.model.modelID });
            return ui.col({ w: "full", gap: 12 }, [
                ui.row({ gap: 8, wrap: true }, [
                    select(view, "rsh-dreaming-project", "Scope", state.scope, [scopeOptions[1], ...(state.projects ?? [])],
                        (scope) => task.spawn(() => loadDream(server, scope))),
                    button(view, "rsh-dreaming-refresh", "Refresh", () => refresh(), state.busy),
                    status ? ui.text(`${status.state} · ${status.pending} pending`) : null,
                ]),
                state.error || status?.error ? ui.text(state.error || status.error, { wrap: true }) : null,
                status ? ui.settingsList({ title: "Dreaming schedule" }, [
                    ui.settingsRow({ id: "dreaming-enabled", title: "Enable Dreaming" }, button(view,
                        "rsh-dreaming-enabled", state.enabled ? "On" : "Off", () => { state.enabled = !state.enabled; dreamPage.Refresh(); }, disabled)),
                    ui.settingsRow({ id: "dreaming-model", title: "Review model" },
                        select(view, "rsh-dreaming-model", "Model", selected, [{ value: "", label: "No model selected" },
                            ...Array.from(modelOptions, ([value, model]) => ({ value, label: model.name ?? value }))],
                            (value) => { state.model = value ? modelRef(modelOptions.get(value)) : null; dreamPage.Refresh(); }, disabled)),
                    ui.field({ key: "rsh-dreaming-interval", label: "Interval in minutes", editor: interval, disabled }),
                    ui.row({ gap: 8, wrap: true }, [
                        button(view, "rsh-dreaming-save", "Save schedule", () => {
                            const text = interval.Text().trim();
                            const minutes = Number(text);
                            if (!text || !Number.isInteger(minutes) || minutes < 0 || minutes > 10080) {
                                state.error = "Enter an interval from 0 to 10,080 minutes.";
                                dreamPage.Refresh();
                                return;
                            }
                            action({ _tag: "configure", settings: { enabled: state.enabled, intervalMinutes: minutes, model: state.model ?? null } });
                        }, disabled, "primary"),
                        button(view, "rsh-dreaming-start", "Run now", () => action({ _tag: "start" }), disabled || status.state === "running"),
                        button(view, "rsh-dreaming-cancel", "Cancel run", () => action({ _tag: "cancel" }), disabled || status.state !== "running"),
                        button(view, "rsh-dreaming-undo", "Undo last change", () => action({ _tag: "undo" }), disabled),
                    ]),
                ]) : null,
                state.rows?.length ? ui.settingsList({ title: "Memory review" }, state.rows.map((row) =>
                    ui.col({ key: row.id, w: "full", gap: 6, pad: 8 }, [
                        ui.text(`${row.kind} · ${row.state}`, { weight: "semibold" }),
                        ui.text(row.explanation, { wrap: true }),
                        ...[row.left, row.right, row.knowledge].filter(Boolean).map((text) => ui.text(text, { wrap: true })),
                        row.state === "pending" ? ui.row({ gap: 8 }, [
                            button(view, `rsh-dreaming-apply-${row.id}`, "Apply", () => task.spawn(async () => {
                                if (row.pinned && !(await Dialog.ConfirmAsync({ title: "Change a pinned memory?",
                                    body: "This proposal changes pinned memories.", confirmLabel: "Apply" }))) return;
                                action({ _tag: "apply", id: row.id, ...(row.pinned ? { confirmPinned: true } : {}) });
                            }), disabled),
                            button(view, `rsh-dreaming-reject-${row.id}`, "Reject", () => action({ _tag: "reject", id: row.id }), disabled),
                        ]) : null,
                    ]))) : status && !state.busy ? ui.text("No proposals on this page.") : null,
                status ? ui.row({ gap: 8 }, [
                    button(view, "rsh-dreaming-previous", "Previous", () => refresh(Math.max(0, state.offset - 20)), state.busy || !state.offset),
                    button(view, "rsh-dreaming-next", "Next", () => refresh(state.offset + 20), state.busy || (state.rows?.length ?? 0) < 20),
                ]) : null,
            ]);
        },
    });

    for (const [id, title, page] of [
        ["rsh.memory", "RSH: Graph Memories", "rsh-memory-graph"],
        ["rsh.memory.settings", "RSH: Memory Settings", "rsh-memory-settings"],
        ["rsh.memory.dreaming", "RSH: Dreaming", "rsh-memory-dreaming"],
    ]) ctx.AddCommand({ id, title, run: () => Layout.OpenSettings(page) });
};
