const ui = require("@opencode/ui");

const protocols = [
    { value: "@opencode/ai/providers/openai-compatible", label: "OpenAI Chat Completions" },
    { value: "@opencode/ai/providers/openai-compatible-responses", label: "OpenAI Responses" },
    { value: "@opencode/ai/providers/anthropic-compatible", label: "Anthropic Messages" },
];
const clientProfiles = [
    ["Aider", 0],
    ["Claude Code", 2],
    ["Cline", 0],
    ["Codex", 1],
    ["Continue", 0],
    ["Copilot CLI", 0],
    ["Crush", 0],
    ["Goose", 0],
    ["Hermes", 0],
    ["Kilo Code", 0],
    ["Kimi", 0],
    ["Kimi Code", 0],
    ["NanoClaw · Claude", 2],
    ["NanoClaw · Codex", 1],
    ["NanoClaw · OpenCode", 0],
    ["OpenClaw", 0],
    ["OpenCode", 0],
    ["OpenHands", 0],
    ["Pi", 0],
    ["Qwen Code", 0],
    ["ZCode", 0],
];
const sources = [
    { value: "opencode", label: "OpenCode" }, { value: "zcode", label: "ZCode" }, { value: "pi", label: "Pi" },
    { value: "openclaw", label: "OpenClaw" }, { value: "hermes", label: "Hermes" },
];
const configPath = "/api/experimental/config";
const describe = (response) => response.json?.message || response.error || `HTTP ${response.status}`;

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Composer = ctx.GetService("Composer");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const name = ctx.CreateEditor("");
    const endpoint = ctx.CreateEditor("");
    const headers = ctx.CreateEditor("");
    const apiKey = ctx.CreateEditor("");
    const model = ctx.CreateEditor("");
    let state;
    let draft;
    let importing;

    const active = () => Servers.Current() || "local";
    async function read(server) {
        const pending = state = { server };
        page.Refresh();
        const response = await Server.RequestAsync("GET", "/api/config", undefined, { server });
        if (state !== pending || active() !== server) return;
        if (!response.ok) pending.error = describe(response);
        else {
            const providers = new Map();
            let titleModel = "";
            for (const entry of response.json) {
                if (entry.type === "directory") break;
                const title = entry.info?.agents?.title;
                if (title) {
                    const selection = title.model;
                    titleModel = typeof selection === "string" ? selection : selection?.providerID && selection.model
                        ? `${selection.providerID}/${selection.model}${selection.variant ? "#" + selection.variant : ""}` : "";
                }
                for (const [id, provider] of Object.entries(entry.info?.providers ?? {})) {
                    const before = providers.get(id);
                    providers.set(id, {
                        name: provider.name ?? before?.name,
                        package: provider.package ?? before?.package,
                        baseURL: provider.settings?.baseURL ?? before?.baseURL,
                        headers: { ...before?.headers, ...provider.headers },
                        models: { ...before?.models, ...provider.models },
                    });
                }
            }
            pending.providers = providers;
            pending.titleModel = titleModel;
            const models = await Server.RequestAsync("GET", "/api/model", undefined,
                { server, directory: Composer.Directory() || undefined });
            if (models.ok) pending.models = models.json?.data ?? [];
        }
        page.Refresh();
    }

    function edit(id, provider) {
        draft = { id, provider, server: active(), directory: Composer.Directory(), package: provider?.package ?? protocols[0].value };
        name.SetText(provider?.name ?? id ?? "");
        endpoint.SetText(provider?.baseURL ?? "");
        headers.SetText(JSON.stringify(provider?.headers ?? {}, null, 2));
        apiKey.SetText("");
        model.SetText("");
        Dialog.Open("rsh-provider");
    }

    function writable(operation) {
        return operation?.server === active() && !operation.busy && Server.CanWrite();
    }

    async function update(operation, work, refresh) {
        if (!writable(operation)) return;
        operation.error = undefined;
        operation.busy = true;
        refresh();
        try { await work(); }
        catch (error) { operation.error = error.message || String(error); }
        finally { operation.busy = false; refresh(); }
    }

    async function patch(current, id, value) {
        const response = await Server.RequestAsync("PATCH", configPath, { providers: { [id]: value } }, { server: current.server });
        if (!response.ok) throw new Error(describe(response));
    }

    async function save(current) {
        const label = name.Text().trim();
        const baseURL = endpoint.Text().trim();
        if (!label || !/^https?:\/\/[^\s/@?#]+(?:\/[^\s?#]*)?$/i.test(baseURL)) {
            throw new Error("Enter a provider name and an HTTP(S) base URL without credentials or a query.");
        }
        const desired = JSON.parse(headers.Text());
        if (!desired || Array.isArray(desired) || typeof desired !== "object") throw new Error("Headers must be a JSON object.");
        const folded = new Set();
        for (const [key, value] of Object.entries(desired)) {
            if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || typeof value !== "string" ||
                /[\r\n]/.test(value) || folded.has(key.toLowerCase())) throw new Error("Enter unique header names and single-line values.");
            folded.add(key.toLowerCase());
        }
        const wanted = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "custom";
        let id = current.id ?? wanted;
        if (!current.id) {
            for (let suffix = 2; state.providers.has(id); suffix++) id = wanted + "-" + suffix;
        }
        const previous = current.provider;
        const changes = {};
        for (const key of Object.keys(previous?.headers ?? {})) {
            if (!Object.hasOwn(desired, key)) changes[key] = null;
        }
        for (const [key, value] of Object.entries(desired)) {
            if (previous?.headers?.[key] !== value) changes[key] = value;
        }
        const patchValue = {
            ...(label !== previous?.name ? { name: label } : {}),
            ...(current.package !== previous?.package ? { package: current.package } : {}),
            ...(baseURL !== previous?.baseURL ? { settings: { baseURL } } : {}),
            ...(Object.keys(changes).length ? { headers: changes } : {}),
        };
        if (Object.keys(patchValue).length) await patch(current, id, patchValue);
        current.id = id;
        const key = apiKey.Text().trim();
        if (key) {
            const options = { server: current.server, directory: current.directory || undefined };
            let path;
            let result;
            for (let attempt = 0; attempt < 12; attempt++) {
                if (draft !== current || active() !== current.server) return;
                const provider = await Server.RequestAsync("GET", "/api/provider/" + Server.EncodeUri(id), undefined, options);
                if (provider.ok) {
                    const integration = provider.json?.data?.integrationID ?? id;
                    path = "/api/integration/" + Server.EncodeUri(integration);
                    result = await Server.RequestAsync("GET", path, undefined, options);
                    if (result.status !== 404) break;
                }
                await task.wait(0.25);
            }
            if (!result?.ok) throw new Error("Provider saved. The key store is unavailable. Try saving the key again.");
            const written = await Server.RequestAsync("POST", path + "/connect/key", { key }, options);
            if (!written.ok) throw new Error("Provider saved. The key was not saved.");
        }
        apiKey.SetText("");
        draft = undefined;
        Dialog.Close();
        await read(current.server);
    }

    const page = ctx.AddSettingsPage({
        id: "rsh-providers", title: "RSH Providers",
        entries: [
            { id: "rsh-provider-editor", title: "Provider connections, models, and imports" },
            { id: "rsh-provider-title-model", title: "Title model" },
        ],
        render(view) {
            const server = active();
            if (state?.server !== server) {
                state = { server };
                task.spawn(() => read(server));
            }
            const current = state;
            const canWrite = Boolean(current.providers) && writable(current);
            const models = new Map((current.models ?? []).map((item) =>
                [`${item.providerID}/${item.id}`, item.name || item.id]));
            if (current.titleModel && !models.has(current.titleModel)) models.set(current.titleModel, current.titleModel);
            return ui.col({ w: "full", gap: 12 }, [
                current.error ? ui.text(current.error, { wrap: true }) : null,
                !current.providers && !current.error ? ui.text("Loading providers…") : null,
                ui.row({ gap: 8, wrap: true }, [
                    ui.button({ key: "rsh-provider-new", text: "Add provider", disabled: !canWrite,
                        onPress: view.Handler(() => edit()) }),
                    ui.button({ text: "Import providers", disabled: !canWrite, onPress: view.Handler(() => {
                        importing = { server, selected: new Set() };
                        Dialog.Open("rsh-provider-import");
                    }) }),
                    ui.button({ text: "Refresh", onPress: view.Handler(() => task.spawn(() => read(server))) }),
                ]),
                current.providers ? ui.settingsRow({ id: "rsh-provider-title-model", title: "Title model" },
                    ui.select({
                        label: "Title model", value: current.titleModel, disabled: !canWrite,
                        options: [{ value: "", label: "Automatic" }, ...Array.from(models, ([value, label]) => ({ value, label }))],
                        onChange: view.Handler(({ value }) => task.spawn(() => update(current, async () => {
                            const result = await Server.RequestAsync("PATCH", configPath,
                                { agents: { title: { model: value || null } } }, { server });
                            if (!result.ok) throw new Error(describe(result));
                            current.titleModel = value;
                        }, () => page.Refresh()))),
                    })) : null,
                current.providers ? ui.settingsList({ title: "Configured providers" },
                    [...current.providers].map(([id, provider]) => ui.settingsRow({
                        id, title: provider.name || id, description: id,
                    }, ui.row({ gap: 6 }, [
                        ui.button({ key: "rsh-provider-edit-" + id, text: "Edit", disabled: !canWrite,
                            onPress: view.Handler(() => edit(id, provider)) }),
                        ui.button({ text: "Remove", disabled: !canWrite, onPress: view.Handler(() => task.spawn(async () => {
                            if (!(await Dialog.ConfirmAsync({ title: "Remove provider?", body: id, destructive: true }))) return;
                            if (state !== current) return;
                            await update(current, async () => {
                                await patch(current, id, null);
                                await read(server);
                                if (state.providers?.has(id)) {
                                    state.error = "This provider is still defined in another configuration source.";
                                    page.Refresh();
                                }
                            }, () => page.Refresh());
                        })) }),
                    ])))) : null,
            ]);
        },
    });

    const editor = ctx.AddDialog({
        id: "rsh-provider", title: "Provider", size: "large",
        render(view) {
            const current = draft;
            if (!current) return null;
            const disabled = !writable(current);
            const refresh = () => editor.Refresh();
            const run = (work) => view.Handler(() => task.spawn(() => update(current, work, refresh)));
            const original = current.provider;
            const add = async (id, label = id) => {
                if (!id || Object.hasOwn(original?.models ?? {}, id)) return;
                await patch(current, current.id, { models: { [id]: { name: label } } });
                current.provider = { ...original, models: { ...original?.models, [id]: { name: label } } };
                model.SetText("");
            };
            const entries = protocols.some((item) => item.value === current.package) ? protocols :
                [...protocols, { value: current.package, label: current.package }];
            return ui.col({ w: "full", gap: 10, pad: 12, scrollY: true }, [
                ui.dialogHeader({ title: current.id ? "Edit provider" : "Add provider" }),
                ui.field({ key: "rsh-provider-name", label: "Name", editor: name, disabled }),
                ui.field({ key: "rsh-provider-url", label: "Base URL", editor: endpoint, disabled }),
                ui.select({ key: "rsh-provider-protocol", label: "API format", value: current.package, options: entries, disabled,
                    onChange: view.Handler(({ value }) => { current.package = value; refresh(); }) }),
                ui.select({ label: "Client profiles", value: "", disabled,
                    options: [{ value: "", label: "Apply a client profile" }, ...clientProfiles.map(([label]) => ({ value: label, label }))],
                    onChange: view.Handler(({ value }) => {
                        const profile = clientProfiles.find(([label]) => label === value);
                        if (!profile) return;
                        try {
                            const values = JSON.parse(headers.Text());
                            for (const key of Object.keys(values)) {
                                if (["accept", "content-type"].includes(key.toLowerCase())) delete values[key];
                            }
                            headers.SetText(JSON.stringify({ ...values, "Content-Type": "application/json",
                                Accept: "application/json, text/event-stream" }, null, 2));
                            current.package = protocols[profile[1]].value;
                            current.error = undefined;
                        } catch { current.error = "Correct the headers JSON before applying a client profile."; }
                        refresh();
                    }) }),
                ui.field({ key: "rsh-provider-headers", label: "HTTP headers (JSON)", editor: headers, mono: true, multiline: true, disabled }),
                ui.field({ key: "rsh-provider-key", label: "API key", editor: apiKey, secure: true, disabled,
                    placeholder: "Leave blank to keep the current key" }),
                current.id && original ? ui.settingsList({ title: "Models in this configuration" }, [
                    ...Object.entries(original.models).map(([id, info]) => ui.settingsRow({ id, title: info.name ?? id },
                        ui.button({ text: "Remove", disabled, onPress: run(async () => {
                            if (!(await Dialog.ConfirmAsync({ title: "Remove model?", body: id, destructive: true })) ||
                                draft !== current || active() !== current.server) return;
                            await patch(current, current.id, { models: { [id]: null } });
                            const next = { ...original.models };
                            delete next[id];
                            current.provider = { ...original, models: next };
                        }) }))),
                    ui.row({ gap: 6, wrap: true }, [
                        ui.field({ label: "Model ID", editor: model, disabled }),
                        ui.button({ text: "Add model", disabled, onPress: run(() => add(model.Text().trim())) }),
                        ui.button({ key: "rsh-provider-probe", text: "Test connection and list models", disabled,
                            onPress: run(async () => {
                                const path = "/api/experimental/provider/" + Server.EncodeUri(current.id) + "/catalog";
                                const result = await Server.RequestAsync("POST", path, undefined,
                                    { server: current.server, directory: current.directory || undefined });
                                if (!result.ok || result.json?.error) throw new Error(result.json?.error ?? describe(result));
                                current.catalog = result.json.models ?? [];
                            }) }),
                    ]),
                    current.catalog ? ui.text(`Connection successful · ${current.catalog.length} models`) : null,
                    ...(current.catalog ?? []).map((item) => ui.settingsRow({ id: "catalog-" + item.id, title: item.name, description: item.id },
                        ui.button({ text: "Add", disabled: disabled || Object.hasOwn(original.models, item.id),
                            onPress: run(() => add(item.id, item.name)) }))),
                ]) : null,
                current.error ? ui.text(current.error, { wrap: true }) : null,
                ui.row({ gap: 8, justify: "end" }, [
                    ui.button({ text: "Cancel", disabled: current.busy, onPress: view.Handler(() => { apiKey.SetText(""); Dialog.Close(); }) }),
                    ui.button({ key: "rsh-provider-save", text: "Save", variant: "primary", disabled, onPress: run(() => save(current)) }),
                ]),
            ]);
        },
    });

    const importer = ctx.AddDialog({
        id: "rsh-provider-import", title: "Import providers", size: "large",
        render(view) {
            const current = importing;
            if (!current) return null;
            const refresh = () => importer.Refresh();
            const run = (work) => view.Handler(() => task.spawn(() => update(current, work, refresh)));
            return ui.col({ w: "full", gap: 8, pad: 12, scrollY: true }, [
                ui.dialogHeader({ title: "Import providers", description: "Review provider addresses and models before importing. Keys are omitted." }),
                ui.select({ label: "Local configuration", value: current.source ?? "", options: [
                    { value: "", label: "Select an app" }, ...sources,
                ], disabled: !writable(current), onChange: view.Handler((event) => {
                    const value = event.value;
                    if (!value) return;
                    task.spawn(() => update(current, async () => {
                        current.source = value;
                        current.entries = undefined;
                        current.selected.clear();
                        const result = await Server.RequestAsync("GET", configPath + "/provider-import/" + value, undefined, { server: current.server });
                        if (!result.ok) throw new Error(describe(result));
                        current.entries = result.json;
                    }, refresh));
                }) }),
                current.entries?.length === 0 ? ui.text("No importable providers found.") : null,
                ...(current.entries ?? []).map((item) => ui.settingsRow({
                    id: item.id, title: item.name, description: `${item.baseURL} · ${item.modelCount} models`,
                }, ui.button({
                    text: item.exists ? "Already configured" : current.selected.has(item.id) ? "Selected" : "Select",
                    disabled: item.exists || !writable(current), onPress: view.Handler(() => {
                        if (current.selected.has(item.id)) current.selected.delete(item.id);
                        else current.selected.add(item.id);
                        refresh();
                    }),
                }))),
                current.error ? ui.text(current.error, { wrap: true }) : null,
                ui.button({ text: "Import selected", variant: "primary", disabled: !writable(current) || !current.selected.size,
                    onPress: run(async () => {
                        const result = await Server.RequestAsync("POST", configPath + "/provider-import/" + current.source,
                            { ids: [...current.selected] }, { server: current.server });
                        if (!result.ok) throw new Error(describe(result));
                        Dialog.Close();
                        await read(current.server);
                    }) }),
            ]);
        },
    });
    ctx.AddCommand({ id: "rsh.providers", title: "RSH: Providers", run: () => Layout.OpenSettings("rsh-providers") });
};
