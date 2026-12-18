const ui = require("@opencode/ui");
const { field: labeledField } = require("./labeled-field.js");

const endpoint = "/api/experimental/config/editor/";
const groups = {
    references: { title: "References", label: "Path or repository", create: (value) => value },
    commands: { title: "Slash commands", label: "Prompt template", create: (value) => ({ template: value }) },
    lsp: { title: "Language servers", label: "Executable", create: (value) => ({ command: [value] }) },
    formatter: { title: "Formatters", label: "Executable", create: (value) => ({ command: [value] }) },
};
const sections = [
    { value: "project", label: "Instructions, references and commands" },
    { value: "extensions", label: "Language servers, formatters and web search" },
];
const json = (value) => JSON.stringify(value, null, 2);
const errorMessage = (response) => response.json?.message || response.error || `HTTP ${response.status}`;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const lines = (value) => value.split("\n").map((line) => line.trim()).filter(Boolean);

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Composer = ctx.GetService("Composer");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const instructions = ctx.CreateEditor("");
    const raw = ctx.CreateEditor("");
    const itemKey = ctx.CreateEditor("");
    const itemValue = ctx.CreateEditor("");
    let state, item;
    const active = () => Servers.Current() || "local";

    function setForm(current, snapshot) {
        current.snapshot = snapshot;
        const values = snapshot[current.section];
        current.form = { ...values };
        current.raw = false;
        current.error = undefined;
        instructions.SetText((values.instructions ?? []).join("\n"));
        raw.SetText(json(values));
    }

    async function read(server, section, directory, scope, catalogs) {
        const current = state = { server, section, directory, scope, catalogs };
        page.Refresh();
        if (!catalogs) {
            const projects = await Server.RequestAsync("GET", "/api/project", undefined, { server });
            if (state !== current || active() !== server) return;
            if (!projects.ok) { current.error = errorMessage(projects); page.Refresh(); return; }
            const providers = await Server.RequestAsync("GET", "/api/websearch/provider", undefined, { server, directory });
            current.catalogs = {
                projects: (Array.isArray(projects.json) ? projects.json : projects.json?.data ?? []).filter((entry) => entry.canonical && entry.id !== "global")
                    .map((entry) => ({ value: entry.canonical, label: entry.name || entry.canonical })),
                providers: (providers.json?.data ?? []).filter((entry) => entry.id && entry.id !== "random")
                    .map((entry) => ({ value: entry.id, label: entry.name || entry.id })),
            };
        }
        if (state !== current || active() !== server) return;
        if (scope === "project" && !current.directory) {
            const here = Composer.Directory();
            current.directory = current.catalogs.projects.find((project) =>
                here === project.value || (here && here.startsWith(project.value + "/")))?.value;
        }
        if (scope === "project" && !current.directory) { page.Refresh(); return; }
        const result = await Server.RequestAsync("GET", endpoint + scope, undefined,
            { server, directory: scope === "project" ? current.directory : undefined });
        if (state !== current || active() !== server) return;
        if (result.ok) setForm(current, result.json);
        else current.error = errorMessage(result);
        page.Refresh();
    }

    function values(current) {
        if (current.raw) {
            const parsed = JSON.parse(raw.Text());
            if (!isRecord(parsed)) throw new Error("Enter a JSON object.");
            return parsed;
        }
        if (current.section !== "project") return current.form;
        const files = lines(instructions.Text());
        return { ...current.form, instructions: files.length ? files : undefined };
    }

    async function save(current) {
        if (state !== current || current.server !== active() || current.busy || !Server.CanWrite()) return;
        current.busy = true;
        current.error = undefined;
        current.notice = undefined;
        page.Refresh();
        try {
            const result = await Server.RequestAsync("PUT", endpoint + current.scope,
                { type: current.section, revision: current.snapshot.revision, values: values(current) },
                { server: current.server, directory: current.scope === "project" ? current.directory : undefined });
            if (!result.ok) throw new Error(errorMessage(result));
            if (state !== current) return;
            setForm(current, result.json);
            current.notice = "Settings saved.";
        } catch (error) {
            current.error = error.message || String(error);
        } finally {
            current.busy = false;
            page.Refresh();
        }
    }

    function edit(current, kind, key) {
        item = { current, kind, key, advanced: Boolean(key) };
        itemKey.SetText(key ?? "");
        itemValue.SetText(key ? json(current.form[kind][key]) : "");
        Dialog.Open("rsh-project-item");
    }

    const page = ctx.AddSettingsPage({
        id: "rsh-project-settings", title: "Project Configuration",
        description: "Instructions, commands and extensions for a project. Manage folders and worktrees above.",
        entries: [
            { id: "rsh-project-instructions", title: "Instructions, references and slash commands" },
            { id: "rsh-project-extensions", title: "Language servers, formatters and web search" },
        ],
        render(view) {
            const server = active();
            if (state?.server !== server) {
                state = { server, scope: "project", section: "project" };
                task.spawn(() => read(server, "project", undefined, "project"));
            }
            const current = state;
            const form = current.form;
            const locked = !form || current.busy || !Server.CanWrite();
            const renderGroup = (kind) => {
                const group = groups[kind];
                const value = form[kind];
                const entries = isRecord(value) ? Object.entries(value) : [];
                return ui.settingsList({ title: group.title }, [
                    typeof value === "boolean" ? ui.text(value ? "Enabled" : "Disabled") : null,
                    ...entries.map(([key, details]) => ui.settingsRow({
                        id: kind + "-" + key,
                        title: key,
                        description: typeof details === "string" ? details :
                            details.template || details.path || details.repository || details.command?.join(" "),
                    }, ui.row({ gap: 6 }, [
                        (kind === "lsp" || kind === "formatter") && isRecord(details) ? ui.button({
                            text: details.disabled ? "Enable" : "Disable", disabled: locked,
                            onPress: view.Handler(() => {
                                current.form[kind] = { ...current.form[kind], [key]: { ...details, disabled: !details.disabled } };
                                page.Refresh();
                            }),
                        }) : null,
                        ui.button({ key: "rsh-project-edit-" + kind + "-" + key, text: "Edit", disabled: locked,
                            onPress: view.Handler(() => edit(current, kind, key)) }),
                        ui.button({ text: "Remove", disabled: locked, onPress: view.Handler(() => {
                            const next = { ...current.form[kind] };
                            delete next[key];
                            current.form[kind] = Object.keys(next).length ? next : undefined;
                            page.Refresh();
                        }) }),
                    ]))),
                    ui.row({ gap: 6, wrap: true }, [
                        ui.button({ key: "rsh-project-add-" + kind, text: "Add", disabled: locked || value === false,
                            onPress: view.Handler(() => edit(current, kind)) }),
                        current.section === "extensions" ? ui.select({ label: group.title + " mode",
                            value: value === false ? "off" : value === true ? "on" : "default",
                            options: [{ value: "default", label: "Default and custom entries" },
                                { value: "off", label: "Disabled" }, { value: "on", label: "Enabled" }],
                            disabled: locked, onChange: view.Handler(({ value }) => {
                                current.form[kind] = value === "off" ? false : value === "on" ? true :
                                    isRecord(current.form[kind]) ? current.form[kind] : undefined;
                                page.Refresh();
                            }) }) : null,
                    ]),
                ]);
            };
            const websearch = form?.websearch;
            const provider = websearch === false ? "off" : websearch?.provider ?? "";
            const search = [{ value: "", label: "Gateway default" }, { value: "off", label: "Disabled" },
                { value: "random", label: "Any available provider" }, ...(current.catalogs?.providers ?? [])];
            if (provider && !search.some((choice) => choice.value === provider)) search.push({ value: provider, label: provider });
            return ui.col({ w: "full", gap: 10 }, [
                ui.select({ label: "Section", key: "rsh-project-section", value: current.section, options: sections, disabled: current.busy,
                    onChange: view.Handler(({ value }) => task.spawn(() => read(server, value, current.directory,
                        value === "project" ? "project" : current.scope, current.catalogs))) }),
                current.section === "extensions" ? ui.select({ label: "Scope", value: current.scope, disabled: current.busy,
                    options: [{ value: "project", label: "Project" }, { value: "global", label: "Global" }],
                    onChange: view.Handler(({ value }) => task.spawn(() => read(server, current.section, current.directory, value, current.catalogs))) }) : null,
                current.scope === "project" ? ui.select({
                    key: "rsh-project-location", label: "Project", value: current.directory || "", disabled: current.busy,
                    options: [{ value: "", label: "Select a project" }, ...(current.catalogs?.projects ?? [])],
                    onChange: view.Handler(({ value }) => {
                        if (value) task.spawn(() => read(server, current.section, value, current.scope, current.catalogs));
                    }),
                }) : null,
                form ? ui.row({ gap: 8, wrap: true }, [
                    ui.button({ key: "rsh-project-raw", text: current.raw ? "Form" : "Edit JSON", disabled: current.busy,
                        onPress: view.Handler(() => {
                            try {
                                if (current.raw) {
                                    current.form = values(current);
                                    instructions.SetText((current.form.instructions ?? []).join("\n"));
                                } else raw.SetText(json(values(current)));
                                current.raw = !current.raw;
                                current.error = undefined;
                            } catch (error) { current.error = error.message || String(error); }
                            page.Refresh();
                        }) }),
                    ui.button({ text: "Reload", disabled: current.busy,
                        onPress: view.Handler(() => task.spawn(() => read(server, current.section, current.directory, current.scope, current.catalogs))) }),
                ]) : null,
                form && current.raw ? labeledField({ key: "rsh-project-json", label: "Section settings (JSON)", editor: raw, mono: true,
                    multiline: true, minH: 180, disabled: locked }) : null,
                form && !current.raw && current.section === "project" ? ui.col({ gap: 10 }, [
                    labeledField({ key: "rsh-project-instruction-paths", label: "Instruction files and URLs (one per line)", editor: instructions,
                        multiline: true, minH: 70, disabled: locked }),
                    ui.settingsRow({ id: "rsh-project-ignore", title: "Ignore external instructions" },
                        ui.button({ key: "rsh-project-ignore-toggle", text: form.ignore_external_instructions === true ? "On" : "Off", disabled: locked,
                            onPress: view.Handler(() => { form.ignore_external_instructions = form.ignore_external_instructions !== true; page.Refresh(); }) })),
                    renderGroup("references"),
                    renderGroup("commands"),
                ]) : null,
                form && !current.raw && current.section === "extensions" ? ui.col({ gap: 10 }, [
                    ui.select({ label: "Web search", value: provider, options: search, disabled: locked, onChange: view.Handler(({ value }) => {
                        form.websearch = value === "off" ? false : value ? { provider: value } : undefined;
                        page.Refresh();
                    }) }),
                    renderGroup("lsp"), renderGroup("formatter"),
                ]) : null,
                current.error ? ui.text(current.error, { wrap: true }) : null,
                current.notice ? ui.text(current.notice) : null,
                form ? ui.button({ key: "rsh-project-save", text: "Save settings", variant: "primary", disabled: locked,
                    onPress: view.Handler(() => task.spawn(() => save(current))) }) : null,
            ]);
        },
    });

    const dialog = ctx.AddDialog({
        id: "rsh-project-item", title: "Configuration entry", size: "large",
        render(view) {
            const current = item;
            if (!current) return null;
            const group = groups[current.kind];
            return ui.col({ gap: 8, pad: 12 }, [
                ui.dialogHeader({ title: current.key ? "Edit " + current.key : group.title }),
                labeledField({ key: "rsh-project-item-name", label: "Name", editor: itemKey, disabled: Boolean(current.key) }),
                labeledField({ key: "rsh-project-item-value", label: current.advanced ? "Entry details (JSON)" : group.label,
                    editor: itemValue, multiline: current.advanced || current.kind === "commands", mono: current.advanced }),
                !current.advanced ? ui.button({ text: "Edit JSON fields", onPress: view.Handler(() => {
                    itemValue.SetText(json(group.create(itemValue.Text())));
                    current.advanced = true;
                    dialog.Refresh();
                }) }) : null,
                current.error ? ui.text(current.error, { wrap: true }) : null,
                ui.row({ gap: 8, justify: "end" }, [
                    ui.button({ text: "Cancel", onPress: view.Handler(() => Dialog.Close()) }),
                    ui.button({ key: "rsh-project-item-apply", text: "Apply", variant: "primary", onPress: view.Handler(() => {
                        if (state !== current.current || active() !== state.server || !Server.CanWrite()) return;
                        const key = itemKey.Text().trim();
                        const input = itemValue.Text().trim();
                        const prior = state.form[current.kind];
                        try {
                            if (!key || !input || ["__proto__", "constructor", "prototype"].includes(key))
                                throw new Error("Enter a name and a value.");
                            if (!current.key && isRecord(prior) && Object.hasOwn(prior, key)) throw new Error("This name already exists.");
                            const entry = current.advanced ? JSON.parse(input) : group.create(input);
                            state.form[current.kind] = { ...(isRecord(prior) ? prior : {}), [key]: entry };
                            Dialog.Close();
                            page.Refresh();
                        } catch (error) { current.error = error.message || String(error); dialog.Refresh(); }
                    }) }),
                ]),
            ]);
        },
    });
    ctx.AddCommand({ id: "rsh.project-config", title: "RSH: Project Configuration", run: () => Layout.OpenSettings("rsh-project-settings") });
};
