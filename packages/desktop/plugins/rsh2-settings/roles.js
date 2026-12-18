const ui = require("@opencode/ui");

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const text = ctx.CreateEditor("");
    let state = {};
    let draft = null;
    const active = () => Servers.Current() || "local";

    async function read(server) {
        const pending = { server };
        state = pending;
        page.Refresh();
        const results = await Promise.all([
            Server.RequestAsync("GET", "/api/experimental/config/agent-roles", undefined, { server }),
            Server.RequestAsync("GET", "/api/model", undefined, { server }),
        ]);
        if (state !== pending) return;
        const [roles, models] = results;
        if (roles.ok && Array.isArray(roles.json)) {
            pending.roles = roles.json;
            pending.models = models.json?.data ?? [];
        } else pending.error = roles.json?.message || roles.error || `HTTP ${roles.status}`;
        page.Refresh();
    }

    async function save(reset) {
        const current = draft;
        if (!current || current.saving || active() !== current.server || !Server.CanWrite()) return;
        const instructions = text.Text().trim();
        if (!reset && (!instructions || instructions.length > 16000)) {
            current.error = "Enter between 1 and 16,000 characters.";
            editor.Refresh();
            return;
        }
        const settings = reset ? null : {
            disabled: current.disabled,
            ...(current.model ? { model: current.model } : {}),
            ...(instructions !== current.role.instructions ? { instructions } : {}),
        };
        current.error = undefined;
        current.saving = true;
        editor.Refresh();
        const result = await Server.RequestAsync("PATCH", "/api/experimental/config",
            { agent_roles: { [current.role.id]: settings } }, { server: current.server });
        if (draft !== current) return;
        if (result.ok) {
            draft = null;
            Dialog.Close();
            await read(current.server);
        } else {
            current.saving = false;
            current.error = result.json?.message || result.error || `HTTP ${result.status}`;
            editor.Refresh();
        }
    }

    const page = ctx.AddSettingsPage({
        id: "rsh-agent-roles", title: "Agent Roles",
        entries: [{ id: "agent-roles", title: "Specialist agent roles" }],
        render(view) {
            const server = active();
            if (state.server !== server) {
                state = { server };
                task.spawn(() => read(server));
            }
            if (!state.roles && !state.error) return ui.text("Loading agent roles…");
            return ui.col({ w: "full", gap: 12 }, [
                state.error ? ui.text(state.error, { wrap: true }) : null,
                state.roles ? ui.settingsList({ title: "Specialist roles" },
                    state.roles.map((role) => ui.settingsRow({
                        id: role.id, title: role.name, description: role.description,
                    }, ui.button({
                        key: `rsh-agent-role-${role.id}`,
                        text: role.settings.disabled ? "Disabled · Edit" : "Edit",
                        disabled: !Server.CanWrite(),
                        onPress: view.Handler(() => {
                            draft = { server, role, disabled: role.settings.disabled ?? false, model: role.settings.model ?? "" };
                            text.SetText(role.settings.instructions ?? role.instructions);
                            Dialog.Open("agent-role-editor");
                        }),
                    })))) : null,
                ui.button({ key: "rsh-agent-role-refresh", text: "Refresh",
                    onPress: view.Handler(() => task.spawn(() => read(server))) }),
            ]);
        },
    });

    const editor = ctx.AddDialog({
        id: "agent-role-editor", title: "Agent role", size: "large",
        render(view) {
            const current = draft;
            if (!current) return null;
            const disabled = current.saving === true || !Server.CanWrite() || active() !== current.server;
            const modelOptions = new Map((state.models ?? []).map((model) =>
                [`${model.providerID}/${model.id}`, model.name || model.id]));
            if (current.model && !modelOptions.has(current.model)) modelOptions.set(current.model, current.model);
            return ui.col({ w: "full", h: "full", gap: 10, pad: 12 }, [
                ui.dialogHeader({ title: current.role.name, description: current.role.description }),
                ui.col({ key: "rsh-role-body", w: "full", grow: 1, shrink: true, minH: 0, gap: 10, scrollY: true }, [
                    ui.settingsRow({ id: "role-enabled", title: "Enabled" }, ui.button({
                        key: "rsh-role-toggle", text: current.disabled ? "Off" : "On", disabled,
                        onPress: view.Handler(() => { current.disabled = !current.disabled; editor.Refresh(); }),
                    })),
                    ui.settingsRow({ id: "role-model", title: "Model override" }, ui.select({
                        key: "rsh-role-model", label: "Model override", value: current.model, disabled,
                        options: [{ value: "", label: "Use default" }, ...Array.from(modelOptions, ([value, label]) => ({ value, label }))],
                        onChange: view.Handler((event) => {
                            if (typeof event?.value !== "string") return;
                            current.model = event.value;
                            editor.Refresh();
                        }),
                    })),
                    ui.text("Role instructions"),
                    ui.field({ key: "rsh-role-instructions", label: "Role instructions", w: "full",
                        grow: 1, minH: 120, multiline: true, editor: text, disabled }),
                ]),
                current.error ? ui.text(current.error, { wrap: true }) : null,
                ui.row({ gap: 8, justify: "end", wrap: true }, [
                    ui.button({ text: "Cancel", disabled: current.saving === true,
                        onPress: view.Handler(() => { draft = null; Dialog.Close(); }) }),
                    ui.button({ key: "rsh-role-reset", text: "Reset", disabled,
                        onPress: view.Handler(() => task.spawn(() => save(true))) }),
                    ui.button({ key: "rsh-role-save", text: "Save", variant: "primary", disabled,
                        onPress: view.Handler(() => task.spawn(() => save(false))) }),
                ]),
            ]);
        },
    });

    ctx.AddCommand({ id: "rsh.agent-roles", title: "RSH: Agent Roles", run: () => Layout.OpenSettings("rsh-agent-roles") });
};
