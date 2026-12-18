const ui = require("@opencode/ui");
const { field: labeledField } = require("./labeled-field.js");

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Layout = ctx.GetService("Layout");
    const Timeline = ctx.GetService("Timeline");
    const active = () => Servers.Current() || "local";
    const errorText = (result) => result.json?.message || result.error || `HTTP ${result.status}`;
    let review = {};
    let settings = {};

    async function check(server, sessionId, run) {
        const pending = { server, sessionId, status: run ? { state: "running" } : null };
        review = pending;
        panel.Refresh();
        const path = `/api/experimental/session/${Server.EncodeUri(sessionId)}/audit`;
        let method = run ? "POST" : "GET";
        do {
            const result = await Server.RequestAsync(method, path, undefined, { server, timeout: 15 });
            if (review !== pending) return;
            if (!result.ok || !result.json?.state) {
                pending.error = errorText(result);
                pending.status = null;
                panel.Refresh();
                return;
            }
            pending.status = result.json;
            panel.Refresh();
            if (pending.status.state !== "running") return;
            method = "GET";
            await task.wait(1.5);
        } while (review === pending);
    }

    function findings(view, sessionId, title, source) {
        return ui.settingsList({ title: `${title} (${source.length})` }, source.map((finding, i) =>
            ui.col({ key: `${title}-${i}`, w: "full", pad: 10, gap: 6 }, [
                ui.text(finding.requirement, { wrap: true, weight: "semibold" }),
                ui.text(finding.fact, { wrap: true }),
                ...finding.evidence.map((entry, j) => ui.col({ key: `audit-source-${j}`, w: "full", gap: 4, pt: 6 }, [
                    ui.text(entry.label, { wrap: true, weight: "semibold" }),
                    ui.text(entry.quote, { wrap: true, selectable: true }),
                    entry.messageID ? ui.button({
                        key: `rsh-audit-evidence-${title}-${i}-${j}`,
                        text: entry.callID ? "Open tool call" : "Open message",
                        variant: "outline",
                        onPress: view.Handler(() => Timeline.ScrollToMessage(sessionId, entry.messageID, {
                            highlight: true, toolCallId: entry.callID,
                        })),
                    }) : null,
                ])),
            ])));
    }

    const panel = ctx.AddPanel({
        id: "audit",
        title: "Audit",
        icon: "status",
        description: "Review this session against the user’s instructions",
        mobile: { title: "Audit", order: 61, kind: "menu", icon: "status" },
        render(view, props) {
            const sessionId = props.sessionId;
            const server = active();
            if (!sessionId) return null;
            if (review.server !== server || review.sessionId !== sessionId) {
                review = { server, sessionId };
                task.spawn(() => check(server, sessionId, false));
            }
            const status = review.status;
            const report = status?.report;
            const running = status?.state === "running";
            const retry = status?.state === "failed";
            const notice = review.error || status?.error || (running ? "Reviewing session…" :
                status?.reason || (!status ? "Checking availability…" : null));
            return ui.col({ w: "full", h: "full", pad: 12, scrollY: true, gap: 14 }, [
                notice ? ui.text(notice, { wrap: true }) : null,
                status?.enabled && !running && Server.CanWrite() ? ui.button({
                    key: "rsh-audit-run", variant: "primary",
                    text: retry ? "Retry audit" : report ? "Run new audit" : "Run audit",
                    onPress: view.Handler(() => task.spawn(() => check(server, sessionId, true))),
                }) : null,
                review.error || status?.enabled === false ? ui.button({
                    key: "rsh-audit-refresh", text: "Check again",
                    onPress: view.Handler(() => task.spawn(() => check(server, sessionId, false))),
                }) : null,
                !running ? ui.button({
                    key: "rsh-audit-model-settings", text: "Audit settings", variant: "ghost",
                    onPress: view.Handler(() => Layout.OpenSettings("rsh2-audit")),
                }) : null,
                report?.confirmed.length ? findings(view, sessionId, "Confirmed discrepancies", report.confirmed) :
                    report?.chunks ? ui.text("No discrepancies confirmed in the material reviewed.", { wrap: true }) : null,
                report?.unverified.length ? findings(view, sessionId, "Unverified claims", report.unverified) : null,
                report?.limitations.length ? ui.settingsList({ title: "What could not be established" },
                    report.limitations.map((text) => ui.text(text, { wrap: true }))) : null,
                report ? ui.text(`${report.providerID}/${report.modelID} · ${report.messages} messages · ${report.trajectoryCalls} model calls · ${report.chunks}/${report.totalChunks} batches reviewed`,
                    { wrap: true, color: "text-weak" }) : null,
            ]);
        },
    });

    ctx.AddCommand({
        id: "rsh.audit", title: "Open Session Audit", requiresSession: true,
        run: () => Layout.OpenPanel("audit"),
    });

    async function loadSettings(server) {
        const pending = { server };
        settings = pending;
        page.Refresh();
        const result = await Server.RequestAsync("GET", "/api/experimental/config/audit", undefined, { server });
        if (settings !== pending) return;
        if (!result.ok) pending.error = errorText(result);
        else {
            pending.value = result.json;
            const models = await Server.RequestAsync("GET", "/api/model", undefined, { server });
            if (settings !== pending) return;
            pending.models = models.ok ? (models.json?.data ?? []) : [];
        }
        page.Refresh();
    }

    async function save(server, patch) {
        const pending = settings;
        if (pending.server !== server || pending.saving || !Server.CanWrite()) return;
        pending.saving = true;
        pending.error = undefined;
        page.Refresh();
        const result = await Server.RequestAsync("PATCH", "/api/experimental/config", patch, { server });
        if (settings !== pending) return;
        if (result.ok) {
            review = {};
            await loadSettings(server);
        } else {
            pending.saving = false;
            pending.error = errorText(result);
            page.Refresh();
        }
    }

    const search = ctx.CreateEditor("");
    let pickedProvider;
    search.Changed.Connect(() => page.Refresh());
    const modelKey = (model) => `${model.providerID}/${model.id}`;
    const page = ctx.AddSettingsPage({
        id: "rsh2-audit", title: "Audit",
        entries: [
            { id: "audit-model", title: "Audit model" },
            { id: "trajectory-recording", title: "Record trajectory" },
        ],
        render(view) {
            const server = active();
            if (settings.server !== server) {
                pickedProvider = undefined;
                search.SetText("");
                settings = { server };
                task.spawn(() => loadSettings(server));
            }
            const value = settings.value;
            const disabled = !Server.CanWrite() || settings.saving === true;
            const byKey = new Map((settings.models ?? []).map((model) => [modelKey(model), model]));
            const selected = value?.model ? modelKey(value.model) : "";
            if (value?.model && !byKey.has(selected)) byKey.set(selected, value.model);
            const providers = [...new Set([...byKey.values()].map((model) => model.providerID))].sort();
            const provider = pickedProvider ?? value?.model?.providerID ?? "";
            const query = search.Text().trim().toLowerCase();
            const matches = [...byKey.entries()].filter(([id, model]) =>
                (!provider || provider === model.providerID) && (!query || (id + " " + (model.name ?? "")).toLowerCase().includes(query)));
            if (selected && !matches.some(([id]) => id === selected)) matches.unshift([selected, byKey.get(selected)]);
            return ui.col({ w: "full", gap: 12 }, [
                settings.error ? ui.text(settings.error, { wrap: true }) : null,
                !value ? settings.error ? ui.button({
                    text: "Retry", onPress: view.Handler(() => task.spawn(() => loadSettings(server))),
                }) : ui.text("Loading Audit settings…") : ui.settingsList({ title: "Session evidence" }, [
                    ui.settingsRow({ id: "trajectory-recording", title: "Record trajectory" }, ui.button({
                        key: "rsh-audit-trajectory-toggle", disabled,
                        text: value.recording ? "Turn off" : "Turn on",
                        onPress: view.Handler(() => task.spawn(() => save(server, { trajectory_recording: !value.recording }))),
                    })),
                    ui.settingsRow({ id: "audit-provider", title: "Provider" }, ui.select({
                        key: "rsh-audit-provider", label: "Provider", value: provider, disabled,
                        options: [{ value: "", label: "All providers" }, ...providers.map((value) => ({ value, label: value }))],
                        onChange: view.Handler(({ value }) => { pickedProvider = value; search.SetText(""); page.Refresh(); }),
                    })),
                    labeledField({ key: "rsh-audit-search", label: "Search models", editor: search, disabled }),
                    ui.settingsRow({ id: "audit-model", title: "Audit model" }, ui.select({
                        key: "rsh-audit-model", label: "Audit model", value: selected, disabled,
                        options: [{ value: "", label: "Session model" }, ...matches.map(([key, model]) =>
                            ({ value: key, label: model.name ? `${model.name} (${model.providerID})` : key }))],
                        onChange: view.Handler((event) => {
                            if (typeof event?.value !== "string" || event.value === selected) return;
                            const model = byKey.get(event.value);
                            task.spawn(() => save(server, { audit_model: model
                                ? { providerID: model.providerID, id: model.id }
                                : null }));
                        }),
                    })),
                ]),
            ]);
        },
    });
};
