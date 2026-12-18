const ui = require("@opencode/ui");
const { field: labeledField, select: labeledSelect } = require("./labeled-field.js");

const route = "/api/experimental/config/editor/";
const message = (response) => response.json?.message || response.error || `HTTP ${response.status}`;
const json = (value) => JSON.stringify(value, null, 2);

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const name = ctx.CreateEditor("");
    const address = ctx.CreateEditor("");
    const cwd = ctx.CreateEditor("");
    const parameters = ctx.CreateEditor("");
    const extra = ctx.CreateEditor("");
    let state;
    let draft;
    const active = () => Servers.Current() || "local";

    async function read(server, scope = "global", directory, projects) {
        const current = state = { server, scope, directory, projects };
        page.Refresh();
        const options = { server, directory };
        if (!projects) {
            const response = await Server.RequestAsync("GET", "/api/project", undefined, { server });
            current.projects = (Array.isArray(response.json) ? response.json : response.json?.data ?? []).filter((item) => item.id !== "global" && item.canonical)
                .map((item) => ({ value: item.canonical, label: item.name || item.canonical }));
        }
        if (state !== current || active() !== server) return;
        if (scope === "project" && !directory) { page.Refresh(); return; }
        const result = await Server.RequestAsync("GET", route + scope, undefined, options);
        if (!result.ok) current.error = message(result);
        else current.settings = result.json;
        const runtime = current.settings ? await Server.RequestAsync("GET", "/api/mcp", undefined, options) : null;
        if (runtime?.ok) current.runtime = new Map((runtime.json?.data ?? []).map((item) => [item.name, item.status]));
        if (state === current) page.Refresh();
    }

    function edit(current, id, config = { type: "local", command: [] }) {
        const { type, command, url, cwd: directory, headers, environment, disabled, ...options } = config;
        draft = { current, id, type, disabled: disabled === true, original: config };
        name.SetText(id ?? "");
        address.SetText(type === "remote" ? url : command[0] ?? "");
        cwd.SetText(directory ?? "");
        parameters.SetText(json(type === "remote" ? headers ?? {} : environment ?? {}));
        extra.SetText(json({ ...(type === "local" ? { args: command.slice(1) } : {}), ...options }));
        Dialog.Open("rsh-mcp-edit");
    }

    async function write(current, id, config) {
        const result = await Server.RequestAsync("PUT", route + current.scope,
            { type: "mcp", revision: current.settings.revision, name: id, config },
            { server: current.server, directory: current.directory });
        if (!result.ok) throw new Error(message(result));
    }

    async function connect(current, id) {
        const options = { server: current.server, directory: current.directory };
        const target = "/api/experimental/mcp/" + Server.EncodeUri(id);
        const result = await Server.RequestAsync("POST", target + "/connect", undefined, options);
        if (!result.ok) throw new Error(message(result));
        for (let attempt = 0; attempt < 12 && state === current && active() === current.server; attempt++) {
            const response = await Server.RequestAsync("GET", "/api/mcp", undefined, options);
            if (!response.ok) throw new Error(message(response));
            current.runtime = new Map((response.json?.data ?? []).map((item) => [item.name, item.status]));
            const status = current.runtime.get(id)?.status;
            if (status && status !== "pending") return;
            await task.wait(0.25);
        }
        current.error = "Still connecting. Refresh to see the latest status.";
    }

    async function action(current, work) {
        if (state !== current || current.server !== active() || current.busy || !Server.CanWrite()) return;
        current.busy = true;
        current.error = undefined;
        page.Refresh();
        try { await work(); }
        catch (error) { current.error = error.message || String(error); }
        finally { current.busy = false; page.Refresh(); }
    }

    const page = ctx.AddSettingsPage({
        id: "rsh-mcp", title: "MCP servers", entries: [{ id: "rsh-mcp-editor", title: "Global and project MCP configuration" }],
        render(view) {
            const server = active();
            if (state?.server !== server) {
                state = { server };
                task.spawn(() => read(server));
            }
            const current = state;
            const canWrite = Boolean(current.settings) && !current.busy && Server.CanWrite();
            const run = (work) => view.Handler(() => task.spawn(() => action(current, work)));
            return ui.col({ w: "full", gap: 12 }, [
                ui.select({ label: "Scope", key: "rsh-mcp-scope", value: current.scope ?? "global",
                    options: [{ value: "global", label: "Global" }, { value: "project", label: "Project" }],
                    onChange: view.Handler(({ value }) => task.spawn(() => read(server, value, undefined, current.projects))) }),
                current.scope === "project" ? ui.select({ label: "Project", key: "rsh-mcp-project", value: current.directory ?? "",
                    options: [{ value: "", label: "Select a project" }, ...(current.projects ?? [])],
                    onChange: view.Handler(({ value }) => task.spawn(() => read(server, "project", value || undefined, current.projects))) }) : null,
                ui.row({ gap: 8, wrap: true }, [
                    ui.button({ key: "rsh-mcp-new", text: "Add MCP server", disabled: !canWrite, onPress: view.Handler(() => edit(current)) }),
                    ui.button({ text: "Refresh", disabled: current.busy,
                        onPress: view.Handler(() => task.spawn(() => read(server, current.scope, current.directory, current.projects))) }),
                ]),
                current.error ? ui.text(current.error, { wrap: true }) : null,
                !current.settings && !current.error && (current.scope !== "project" || current.directory) ? ui.text("Loading MCP settings…") : null,
                ...Object.entries(current.settings?.mcp ?? {}).map(([id, config]) => {
                    const status = current.runtime?.get(id);
                    return ui.settingsRow({ id, title: id, description: [config.type, status?.status, status?.error].filter(Boolean).join(" · ") },
                        ui.row({ gap: 6, wrap: true }, [
                            ui.button({ key: "rsh-mcp-edit-" + id, text: "Edit", disabled: !canWrite,
                                onPress: view.Handler(() => edit(current, id, config)) }),
                            ui.button({ text: "Test connection", disabled: !canWrite || config.disabled === true,
                                onPress: run(() => connect(current, id)) }),
                            ui.button({ text: "Remove", disabled: !canWrite, onPress: run(async () => {
                                if (!(await Dialog.ConfirmAsync({ title: "Remove MCP server?", body: id, destructive: true })) ||
                                    state !== current || active() !== current.server) return;
                                await write(current, id, null);
                                await read(server, current.scope, current.directory, current.projects);
                            }) }),
                        ]));
                }),
            ]);
        },
    });

    const editor = ctx.AddDialog({
        id: "rsh-mcp-edit", title: "MCP server", size: "large",
        render(view) {
            const form = draft;
            if (!form) return null;
            const binding = form.current;
            const disabled = binding !== state || binding.server !== active() || form.busy || !Server.CanWrite();
            const submit = (probe) => view.Handler(() => task.spawn(async () => {
                if (disabled || state !== binding || active() !== binding.server) return;
                form.error = undefined;
                form.status = undefined;
                form.busy = true;
                editor.Refresh();
                try {
                    const id = name.Text().trim();
                    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id)) throw new Error("Enter a valid server name.");
                    if (!form.id && Object.hasOwn(binding.settings.mcp, id)) throw new Error("This name already exists in this scope.");
                    const values = JSON.parse(parameters.Text());
                    const options = JSON.parse(extra.Text());
                    if (!values || typeof values !== "object" || Array.isArray(values) ||
                        !options || typeof options !== "object" || Array.isArray(options)) throw new Error("Use JSON objects for settings.");
                    const { args, ...rest } = options;
                    if (args !== undefined && (!Array.isArray(args) || args.some((item) => typeof item !== "string")))
                        throw new Error("Arguments must be an array of strings.");
                    const target = address.Text().trim();
                    const fields = form.type === "local"
                        ? { command: [target, ...(args ?? [])], cwd: cwd.Text().trim() || undefined, environment: values }
                        : { url: target, headers: values };
                    const config = { ...rest, ...fields, type: form.type, disabled: form.disabled };
                    if (probe) {
                        const result = await Server.RequestAsync("POST", "/api/experimental/mcp/probe", { name: id, config },
                            { server: binding.server, directory: binding.directory });
                        if (!result.ok || result.json?.status !== "connected") throw new Error(result.json?.error || message(result));
                        form.status = "Connected and read the tool catalog.";
                        return;
                    }
                    await write(binding, id, config);
                    Dialog.Close();
                    await read(binding.server, binding.scope, binding.directory, binding.projects);
                } catch (error) { form.error = error.message || String(error); }
                finally { form.busy = false; editor.Refresh(); }
            }));
            return ui.col({ w: "full", h: "full", gap: 8, pad: 12 }, [
                ui.dialogHeader({ title: form.id || "Add MCP server", description: binding.scope === "project" ? binding.directory : "Global settings" }),
                ui.col({ key: "rsh-mcp-fields", w: "full", grow: 1, shrink: true, minH: 0, gap: 8, scrollY: true }, [
                    labeledField({ key: "rsh-mcp-name", label: "Name", editor: name, disabled: disabled || Boolean(form.id) }),
                    labeledSelect({ label: "Transport", value: form.type, disabled, options: [
                        { value: "local", label: "Local command" }, { value: "remote", label: "Remote HTTP" },
                    ], onChange: view.Handler(({ value }) => {
                        if (value === form.type) return;
                        form.type = value;
                        address.SetText("");
                        parameters.SetText("{}");
                        extra.SetText(value === "local" ? '{"args":[]}' : "{}");
                        editor.Refresh();
                    }) }),
                    labeledField({ key: "rsh-mcp-address", label: form.type === "local" ? "Executable" : "Server URL", editor: address, disabled }),
                    form.type === "local" ? labeledField({ label: "Working directory", editor: cwd, disabled }) : null,
                    labeledField({ label: form.type === "local" ? "Environment (JSON)" : "Headers (JSON)",
                        editor: parameters, multiline: true, disabled }),
                    labeledField({ label: form.type === "local" ? "Arguments and options (JSON)" : "Options (JSON)",
                        editor: extra, multiline: true, disabled }),
                    ui.button({ text: form.disabled ? "Disabled" : "Enabled", disabled,
                        onPress: view.Handler(() => { form.disabled = !form.disabled; editor.Refresh(); }) }),
                ]),
                form.status ? ui.text(form.status, { wrap: true }) : null,
                form.error ? ui.text(form.error, { wrap: true }) : null,
                ui.row({ key: "rsh-mcp-footer", gap: 8, justify: "end" }, [
                    ui.button({ text: "Cancel", disabled: form.busy, onPress: view.Handler(() => Dialog.Close()) }),
                    ui.button({ key: "rsh-mcp-probe", text: "Test draft", disabled, onPress: submit(true) }),
                    ui.button({ key: "rsh-mcp-save", text: "Save", variant: "primary", disabled,
                        onPress: submit(false) }),
                ]),
            ]);
        },
    });
    ctx.AddCommand({ id: "rsh.mcp", title: "RSH: MCP servers", run: () => Layout.OpenSettings("rsh-mcp") });
};
