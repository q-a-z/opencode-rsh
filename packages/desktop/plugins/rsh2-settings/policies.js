const ui = require("@opencode/ui");
const { field: labeledField, select: labeledSelect } = require("./labeled-field.js");

const settings = "/api/experimental/config/editor/global";
const savedPath = "/api/permission/saved";
const outcomes = ["allow", "ask", "deny"].map((value) => ({ value, label: value }));
const managedActions = [
    "provider.use", "tool.use", "experimental.tool.auto", "experimental.permission.save", "experimental.server.pair",
    "integration.connect", "integration.use", "mcp.use", "skill.use", "plugin.use", "websearch.use",
].map((value) => ({ value, label: value }));
const problem = (response) => response.json?.message || response.error || `HTTP ${response.status}`;

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Composer = ctx.GetService("Composer");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const action = ctx.CreateEditor("");
    const resource = ctx.CreateEditor("");
    let state, draft;
    const active = () => Servers.Current() || "local";

    async function read(server, directory) {
        const pending = state = { server, directory };
        page.Refresh();
        const config = await Server.RequestAsync("GET", settings, undefined, { server });
        if (state !== pending || active() !== server) return;
        if (!config.ok) pending.error = problem(config);
        else {
            pending.settings = config.json;
            const agents = await Server.RequestAsync("GET", "/api/agent", undefined, { server, directory });
            if (agents.ok) pending.agents = agents.json?.data ?? [];
            else pending.effectiveError = "Could not read the effective agent rules.";
            const saved = await Server.RequestAsync("GET", savedPath, undefined, { server, directory });
            if (saved.ok) pending.saved = saved.json?.data ?? [];
            else pending.effectiveError = "Could not read saved approvals for this project.";
        }
        if (state === pending) page.Refresh();
    }

    function start(kind, agent) {
        const current = state;
        const rules = kind === "policies" ? current.settings.policies :
            agent ? current.settings.agents[agent.id] ?? [] : current.settings.permissions;
        draft = { current, kind, agent, rules: rules.slice(), original: JSON.stringify(rules), effect: "ask" };
        select(draft);
        Dialog.Open("rsh-permission-rules");
    }

    function select(form, index) {
        const rule = index === undefined ? undefined : form.rules[index];
        form.index = index;
        form.effect = rule?.effect ?? (form.kind === "policies" ? "deny" : "ask");
        form.policyAction = rule?.action ?? "tool.use";
        action.SetText(rule?.action ?? "");
        resource.SetText(rule?.resource ?? "");
    }

    async function save(form) {
        const current = form.current;
        if (state !== current || active() !== current.server || !Server.CanWrite() || form.busy) return;
        form.busy = true;
        form.error = undefined;
        editor.Refresh();
        try {
            const response = await Server.RequestAsync("PUT", settings, {
                type: form.kind, revision: current.settings.revision, rules: form.rules,
                ...(form.agent ? { agent: form.agent.id } : {}),
            }, { server: current.server });
            if (!response.ok) { form.error = problem(response); return; }
            Dialog.Close();
            await read(current.server, current.directory);
        } finally { form.busy = false; editor.Refresh(); }
    }

    const page = ctx.AddSettingsPage({
        id: "rsh-policies", title: "Policies & approvals",
        entries: [{ id: "rsh-permission-rules", title: "Permission rules and saved approvals" }],
        render(view) {
            const server = active();
            const directory = Composer.Directory() || undefined;
            if (state?.server !== server || state?.directory !== directory) {
                state = { server, directory };
                task.spawn(() => read(server, directory));
            }
            const current = state;
            const editButton = (key, kind, agent) => ui.button({
                key, text: "View rules", disabled: !current.settings,
                onPress: view.Handler(() => start(kind, agent)),
            });
            return ui.col({ w: "full", gap: 12 }, [
                current.error ? ui.text(current.error, { wrap: true }) : null,
                current.effectiveError ? ui.text(current.effectiveError, { wrap: true }) : null,
                ui.row({ w: "full", justify: "end" }, [
                    ui.button({ key: "rsh-permission-refresh", text: "Refresh rules",
                        onPress: view.Handler(() => task.spawn(() => read(server, directory))) }),
                ]),
                current.settings ? ui.settingsList({ title: "Gateway rules · all agents" }, [
                    ui.settingsRow({ id: "global", title: "Global tool permissions" }, ui.row({ gap: 8, align: "center" }, [
                        ui.text(current.settings.permissions.length
                            ? `${current.settings.permissions.length} configured rules` : "Gateway defaults", { color: "text-weak" }),
                        editButton("rsh-permission-global", "permissions"),
                    ])),
                ]) : null,
                current.agents ? ui.settingsList({ title: "By agent" }, [...current.agents].sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id)).map((agent) => {
                    const rules = Array.isArray(agent.permissions) ? agent.permissions : [];
                    const summary = rules.slice(0, 2).map((rule) => `${rule.effect} ${rule.action} ${rule.resource}`).join(" · ");
                    const overrides = current.settings?.agents[agent.id]?.length ?? 0;
                    return ui.row({ key: "rsh-policy-agent-" + agent.id, w: "full", minH: 38,
                        px: 12, py: 4, gap: 8, align: "center" }, [
                        ui.text(agent.name ?? agent.id, { weight: "medium" }),
                        ui.text(summary || "No rules", { color: "text-weak", grow: 1, shrink: true, minW: 0, noWrap: true, truncate: true }),
                        ui.text(`${rules.length} rules${overrides ? ` · ${overrides} overrides` : ""}`, { color: "text-weak" }),
                        editButton("rsh-permission-agent-" + agent.id, "permissions", agent),
                    ]);
                })) : null,
                current.settings ? ui.settingsList({ title: "Access policies" }, [
                    ui.settingsRow({ id: "access", title: "Providers, tools, integrations and approvals" },
                        editButton("rsh-permission-access", "policies")),
                ]) : null,
                current.saved ? ui.settingsList({ title: "Saved approvals for the active project" }, current.saved.length
                    ? current.saved.map((rule) => ui.settingsRow({ id: rule.id, title: rule.action, description: rule.resource },
                        ui.button({ text: "Revoke", disabled: !Server.CanWrite(), onPress: view.Handler(() => task.spawn(async () => {
                            if (!(await Dialog.ConfirmAsync({ title: "Revoke saved approval?", body: rule.resource, destructive: true })) ||
                                state !== current || server !== active()) return;
                            const result = await Server.RequestAsync("DELETE", savedPath + "/" + Server.EncodeUri(rule.id),
                                undefined, { server });
                            if (result.ok) await read(server, directory);
                            else { current.error = problem(result); page.Refresh(); }
                        })) })))
                    : [ui.text("No saved approvals.")]) : null,
            ]);
        },
    });

    const editor = ctx.AddDialog({
        id: "rsh-permission-rules", title: "Permission rules", size: "large",
        render(view) {
            const form = draft;
            if (!form) return null;
            const managed = form.kind === "policies";
            const disabled = form.busy || form.current !== state || form.current.server !== active() || !Server.CanWrite();
            const refresh = (work) => view.Handler(() => { work(); editor.Refresh(); });
            const move = (index, step) => {
                const [rule] = form.rules.splice(index, 1);
                form.rules.splice(index + step, 0, rule);
                select(form);
            };
            const text = (rule) => `${rule.action} · ${rule.resource} · ${rule.effect}`;
            return ui.col({ w: "full", h: "full", gap: 8, pad: 12 }, [
                ui.dialogHeader({ title: form.agent?.name ?? form.agent?.id ?? (managed ? "Access policies" : "Default tool permission rules") }),
                ui.col({ key: "rsh-permission-body", w: "full", grow: 1, shrink: true, minH: 0, gap: 8, scrollY: true }, [
                    ...form.rules.map((rule, index) => ui.settingsRow({ id: "rule-" + index, title: text(rule) }, ui.row({ gap: 4, wrap: true }, [
                        ui.button({ text: "Edit", disabled, onPress: refresh(() => select(form, index)) }),
                        ui.button({ text: "Up", disabled: disabled || index === 0, onPress: refresh(() => move(index, -1)) }),
                        ui.button({ text: "Down", disabled: disabled || index === form.rules.length - 1, onPress: refresh(() => move(index, 1)) }),
                        ui.button({ text: "Remove", disabled, onPress: refresh(() => { form.rules.splice(index, 1); select(form); }) }),
                    ]))),
                    managed ? labeledSelect({ label: "Action", value: form.policyAction, disabled, options: managedActions,
                        onChange: view.Handler(({ value }) => { form.policyAction = value; editor.Refresh(); }) }) :
                        labeledField({ key: "rsh-permission-action", label: "Action", editor: action, disabled }),
                    labeledField({ key: "rsh-permission-resource", label: "Resource pattern", editor: resource, disabled }),
                    labeledSelect({ label: "Decision", value: form.effect, disabled, options: managed ? outcomes.filter((entry) => entry.value !== "ask") : outcomes,
                        onChange: view.Handler(({ value }) => { form.effect = value; editor.Refresh(); }) }),
                    ui.row({ gap: 8, wrap: true }, [
                        ui.button({ key: "rsh-permission-stage", text: form.index === undefined ? "Add rule" : "Apply edit", disabled,
                            onPress: refresh(() => {
                                const act = managed ? form.policyAction : action.Text().trim();
                                const value = resource.Text().trim();
                                if (!act || !value) { form.error = "Enter an action and a resource pattern."; return; }
                                const rule = { action: act, resource: value, effect: form.effect };
                                if (form.index === undefined) form.rules.push(rule);
                                else form.rules[form.index] = rule;
                                form.error = undefined;
                                select(form);
                            }) }),
                        form.index === undefined ? null : ui.button({ text: "Cancel edit", disabled, onPress: refresh(() => select(form)) }),
                    ]),
                    form.agent?.permissions ? ui.settingsList({ title: "Effective tool rules for this agent" },
                        form.agent.permissions.map((rule) => ui.text(text(rule), { wrap: true }))) : null,
                ]),
                form.error ? ui.text(form.error, { wrap: true }) : null,
                ui.row({ key: "rsh-permission-footer", gap: 8, justify: "end", wrap: true }, [
                    ui.button({ text: "Close", disabled: form.busy, onPress: view.Handler(() => Dialog.Close()) }),
                    ui.button({ key: "rsh-permission-save", text: "Save rules", variant: "primary",
                        disabled: disabled || form.original === JSON.stringify(form.rules), onPress: view.Handler(() => task.spawn(() => save(form))) }),
                ]),
            ]);
        },
    });
    ctx.AddCommand({ id: "rsh.policies", title: "RSH: Policies & approvals", run: () => Layout.OpenSettings("rsh-policies") });
};
