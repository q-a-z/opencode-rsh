const gatewaySettings = require("./gateway-settings.js");
const usage = require("./usage.js");
const projectSettings = require("./project-settings.js");
const themeEditor = require("./theme-editor.js");
const plugin = require("@opencode/plugin");
const mcpSettings = require("./mcp-settings.js");
const policies = require("./policies.js");
const providers = require("./providers.js");
const ui = require("@opencode/ui");
const trajectory = require("./trajectory.js");
const audit = require("./audit.js");
const memories = require("./memories.js");
const tokenSaver = require("./token-saver.js");
const roles = require("./roles.js");
const contextTools = require("./context-tools.js");
const artifacts = require("./artifacts.js");

const displayName = (id) => id === "policy" ? "System" : id === "system" ? "Harness" : id;
const message = (result) => result.error || `HTTP ${result.status}`;

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const editor = ctx.CreateEditor("");
    const active = () => Servers.Current() || "local";
    let state = { tag: "idle" };
    let draft = null;

    async function refresh(server) {
        const pending = { tag: "loading", server };
        state = pending;
        page.Refresh();
        const result = await Server.RequestAsync("GET", "/api/experimental/prompt", undefined, { server });
        if (state !== pending) return;
        state = result.ok && Array.isArray(result.json)
            ? { tag: "ready", server, entries: result.json.filter((entry) =>
                entry && typeof entry.id === "string" && typeof entry.default === "string") }
            : { tag: "failed", server, message: message(result) };
        page.Refresh();
    }

    function close() {
        draft = null;
        editor.SetText("");
        Dialog.Close();
    }

    async function save(reset) {
        const opened = draft;
        if (!opened || opened.saving || active() !== opened.server || !Server.CanWrite()) return;
        opened.saving = true;
        opened.error = undefined;
        dialog.Refresh();
        const value = reset ? null : editor.Text();
        const result = await Server.RequestAsync("PATCH", "/api/experimental/config", {
            prompts: { [opened.prompt.id]: value },
        }, { server: opened.server });
        if (draft !== opened) return;
        if (!result.ok) {
            opened.saving = false;
            opened.error = message(result);
            dialog.Refresh();
            return;
        }
        close();
        await refresh(active());
    }

    const dialog = ctx.AddDialog({
        id: "prompt-editor",
        title: "Edit system prompt",
        size: "x-large",
        render(view) {
            const opened = draft;
            if (!opened) return null;
            const writable = !opened.saving && active() === opened.server && Server.CanWrite();
            return ui.col({ w: "full", h: "full" }, [
                ui.dialogHeader({ title: "Edit system prompt", description: displayName(opened.prompt.id), hideClose: true }),
                ui.col({ w: "full", px: 16, grow: 1, shrink: true, minH: 0 }, [
                    ui.field({ key: "rsh2-prompt-value", w: "full", grow: 1, shrink: true, minH: 0,
                        editor, multiline: true, mono: true, disabled: !writable }),
                ]),
                ui.col({ w: "full", pad: 16, gap: 10 }, [
                    opened.error ? ui.text(opened.error, { color: "text-weak", wrap: true }) : null,
                    ui.row({ w: "full", gap: 8, justify: "end" }, [
                        ui.button({ key: "rsh2-prompt-reset", text: "Reset", disabled: !writable || opened.prompt.override === undefined,
                            onPress: view.Handler(() => task.spawn(() => save(true))) }),
                        ui.button({ key: "rsh2-prompt-cancel", text: "Cancel", disabled: opened.saving,
                            onPress: view.Handler(close) }),
                        ui.button({ key: "rsh2-prompt-save", text: "Save", variant: "primary", disabled: !writable,
                            onPress: view.Handler(() => task.spawn(() => save(false))) }),
                    ]),
                ]),
            ]);
        },
    });

    const page = ctx.AddSettingsPage({
        id: "rsh2-prompts",
        title: "Prompts",
        description: "View and edit system prompts on the connected RSH server.",
        entries: [{ id: "rsh2-prompt-list", title: "System prompts", keywords: "prompt override reset system" }],
        render(view) {
            const server = active();
            if (state.tag === "idle" || state.server !== server) {
                state = { tag: "loading", server };
                task.spawn(() => refresh(server));
            }
            if (state.tag === "loading") return ui.text("Loading system prompts…");
            const rows = state.tag === "ready" ? state.entries.map((prompt) =>
                ui.settingsRow({ id: `rsh2-prompt-${prompt.id}`, title: displayName(prompt.id),
                    description: prompt.override === undefined ? "Default" : "Modified" }, ui.button({
                    key: `rsh2-edit-${prompt.id}`, text: "Edit", disabled: !Server.CanWrite(),
                    onPress: view.Handler(() => {
                        draft = { prompt, server, saving: false };
                        editor.SetText(prompt.override ?? prompt.default);
                        Dialog.Open("prompt-editor");
                    }),
                }))) : [ui.text(state.message, { wrap: true })];
            return ui.col({ w: "full", gap: 14 }, [
                ui.settingsList({ title: "System prompts" }, rows),
                ui.button({ key: "rsh2-prompt-refresh", text: "Refresh", onPress: view.Handler(() => task.spawn(() => refresh(server))) }),
            ]);
        },
    });
    ctx.AddCommand({ id: "rsh2.prompts", title: "rsh2: Open Prompts", run: () => Layout.OpenSettings("rsh2-prompts") });
    trajectory.mount(ctx);
    audit.mount(ctx);
    memories.mount(ctx);
    tokenSaver.mount(ctx);
    roles.mount(ctx);
    gatewaySettings.mount(ctx);
    providers.mount(ctx);
    mcpSettings.mount(ctx);
    policies.mount(ctx);
    projectSettings.mount(ctx);
    themeEditor.mount(ctx);
    usage.mount(ctx);
    contextTools.mount(ctx);
    artifacts.mount(ctx);
});
