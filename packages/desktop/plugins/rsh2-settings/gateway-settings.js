const ui = require("@opencode/ui");
const { field: labeledField, select: labeledSelect } = require("./labeled-field.js");

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Commands = ctx.GetService("Commands");
    const root = "/api/experimental/config/editor/global";
    const active = () => Servers.Current() || "local";

    function register(type, title, snapshotKey) {
        const agent = type === "agents";
        const fields = Object.fromEntries((agent ? ["depth"] : ["buffer", "tokens", "max_lines", "max_bytes"])
            .map((key) => [key, ctx.CreateEditor("")]));
        let state;

        async function load(server) {
            const pending = state = { server, busy: true };
            page.Refresh();
            try {
                const result = await Server.RequestAsync("GET", root, undefined, { server });
                if (!result.ok) throw new Error(result.json?.message || result.error || `HTTP ${result.status}`);
                const available = agent ? await Server.RequestAsync("GET", "/api/agent", undefined, { server }) : null;
                if (state !== pending) return;
                pending.snapshot = result.json;
                pending.value = result.json[snapshotKey] || {};
                pending.agents = available?.json?.data ?? [];
                const value = pending.value;
                if (agent) fields.depth.SetText(String(value.subagent_depth ?? ""));
                else {
                    fields.buffer.SetText(String(value.compaction?.buffer ?? ""));
                    fields.tokens.SetText(String(value.compaction?.keep?.tokens ?? ""));
                    fields.max_lines.SetText(String(value.tool_output?.max_lines ?? ""));
                    fields.max_bytes.SetText(String(value.tool_output?.max_bytes ?? ""));
                }
            } catch (error) {
                pending.error = error.message;
            } finally {
                pending.busy = false;
                if (state === pending) page.Refresh();
            }
        }

        function number(editor, name, percent = false) {
            const text = editor.Text().trim();
            if (!text) return undefined;
            if (percent && /^\d+(?:\.\d+)?%$/.test(text)) return text;
            const value = Number(text);
            if (!/^\d+$/.test(text) || !Number.isSafeInteger(value)) throw new Error(name + " must be a nonnegative integer.");
            return value;
        }

        async function save(current) {
            if (state !== current || active() !== current.server || current.busy || !Server.CanWrite()) return;
            current.busy = true;
            current.error = undefined;
            page.Refresh();
            try {
                const value = current.value;
                const values = agent ? {
                    default_agent: value.default_agent || undefined,
                    subagent_depth: number(fields.depth, "Subagent depth"),
                } : {
                    ...value,
                    compaction: {
                        ...value.compaction,
                        buffer: number(fields.buffer, "Buffer", true),
                        keep: { ...value.compaction?.keep, tokens: number(fields.tokens, "Retained context") },
                    },
                    tool_output: {
                        ...value.tool_output,
                        max_lines: number(fields.max_lines, "Maximum lines"),
                        max_bytes: number(fields.max_bytes, "Maximum bytes"),
                    },
                };
                const result = await Server.RequestAsync("PUT", root, {
                    type, revision: current.snapshot.revision, values,
                }, { server: current.server });
                if (!result.ok) throw new Error(result.json?.message || result.error || `HTTP ${result.status}`);
                if (state === current) {
                    current.snapshot = result.json;
                    current.value = result.json[snapshotKey];
                    current.notice = "Settings saved.";
                }
            } catch (error) {
                current.error = error.message;
            } finally {
                current.busy = false;
                if (state === current) page.Refresh();
            }
        }

        const page = ctx.AddSettingsPage({
            id: "rsh-gateway-" + type, title, entries: [{ id: type, title }],
            render(view) {
                const server = active();
                if (state?.server !== server) {
                    state = { server, busy: true };
                    task.spawn(() => load(server));
                }
                const current = state;
                const value = current.value;
                const disabled = current.busy || !Server.CanWrite();
                const toggle = (id, label, on, change) => ui.settingsRow({ id, title: label }, ui.button({
                    text: on ? "On" : "Off", disabled, onPress: view.Handler(() => { change(!on); page.Refresh(); }),
                }));
                const spacedRow = (control) => ui.col({ w: "full", py: 12 }, [control]);
                const field = (id, label) => spacedRow(labeledField({
                    key: "rsh-gateway-" + id, label, editor: fields[id], disabled,
                }));
                const options = new Map((current.agents ?? []).filter((entry) => entry.mode !== "subagent")
                    .map((entry) => [entry.id ?? entry.name, entry.name ?? entry.id]).filter(([id]) => id));
                if (value?.default_agent && !options.has(value.default_agent)) options.set(value.default_agent, value.default_agent);
                return ui.col({ w: "full", gap: 12 }, [
                    current.error ? ui.text(current.error, { wrap: true }) : null,
                    current.notice ? ui.text(current.notice) : null,
                    !value && current.busy ? ui.text("Loading settings…") : null,
                    value && agent ? ui.settingsList({ title }, [
                        spacedRow(labeledSelect({ label: "Default agent", disabled, value: value.default_agent ?? "",
                            options: [{ value: "", label: "Gateway default" }, ...Array.from(options, ([value, label]) => ({ value, label }))],
                            onChange: view.Handler((event) => { value.default_agent = event.value || undefined; page.Refresh(); }) })),
                        field("depth", "Subagent depth"),
                    ]) : null,
                    value && !agent ? ui.settingsList({ title: "Context and tool output" }, [
                        toggle("compaction-auto", "Automatic compaction", value.compaction?.auto !== false,
                            (on) => { value.compaction = { ...value.compaction, auto: on }; }),
                        toggle("compaction-background", "Prepare summaries in background", value.compaction?.background !== false,
                            (on) => { value.compaction = { ...value.compaction, background: on }; }),
                        field("buffer", "Context buffer (tokens or percent)"),
                        field("tokens", "Retained context"),
                        field("max_lines", "Maximum output lines"),
                        field("max_bytes", "Maximum output bytes"),
                        toggle("trajectory-recording", "Record trajectory", value.trajectory_recording !== false,
                            (on) => { value.trajectory_recording = on; }),
                        Servers.Endpoint(server)?.sameMachine ? spacedRow(ui.button({ text: "Open Trajectory folder", disabled,
                            onPress: view.Handler(() => Commands.Run("rsh.open-trajectory-folder")) })) : null,
                    ]) : null,
                    ui.row({ gap: 8 }, [
                        ui.button({ text: "Reload", disabled: current.busy, onPress: view.Handler(() => task.spawn(() => load(server))) }),
                        value ? ui.button({ text: "Save settings", variant: "primary", disabled,
                            onPress: view.Handler(() => task.spawn(() => save(current))) }) : null,
                    ]),
                ]);
            },
        });
    }

    register("agents", "Agent Defaults", "agentDefaults");
    register("context", "Context", "context");
};
