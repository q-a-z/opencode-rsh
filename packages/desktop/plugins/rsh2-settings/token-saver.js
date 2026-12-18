const ui = require("@opencode/ui");
const { field: labeledField } = require("./labeled-field.js");

const controls = [
    ["caveman", "Concise responses"],
    ["leanCode", "Lean code"],
    ["quietTools", "Quiet routine tools"],
    ["budgetToolOutput", "Turn output budget"],
    ["rtk", "Compress supported shell output with RTK"],
    ["ignoreExternalInstructions", "Ignore external instruction files"],
];

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Sessions = ctx.GetService("Sessions");
    const Layout = ctx.GetService("Layout");
    const temperature = ctx.CreateEditor("");
    const topP = ctx.CreateEditor("");
    let state = {};

    async function read(server, sessionId) {
        const pending = { server, sessionId };
        state = pending;
        page.Refresh();
        const result = await Server.RequestAsync("GET", "/api/session/" + Server.EncodeUri(sessionId), undefined, { server });
        const location = await Server.RequestAsync("GET", "/api/location", undefined, { server });
        pending.rtk = location.ok && location.json?.rshComposer?.rtk === true;
        if (state !== pending) return;
        if (result.ok) {
            pending.value = result.json?.data?.metadata?.rshComposer ?? {};
            temperature.SetText(String(pending.value.samplingProfile?.temperature ?? ""));
            topP.SetText(String(pending.value.samplingProfile?.topP ?? ""));
            const project = await Server.RequestAsync("GET", "/api/experimental/session/" +
                Server.EncodeUri(sessionId) + "/project-instructions", undefined, { server });
            if (state !== pending) return;
            if (project.ok) pending.project = project.json;
        }
        else pending.error = result.json?.message || result.error || `HTTP ${result.status}`;
        page.Refresh();
    }

    async function change(server, sessionId, updates) {
        const current = state;
        if (updates.rtk === true && !current.rtk) return;
        if (current.saving || current.server !== server || current.sessionId !== sessionId || !Server.CanWrite()) return;
        current.error = undefined;
        current.saving = true;
        page.Refresh();
        const path = "/api/experimental/session/" + Server.EncodeUri(sessionId);
        const result = Object.hasOwn(updates, "project")
            ? await Server.RequestAsync("PATCH", path + "/project-instructions", { ignore: updates.project }, { server })
            : await Server.RequestAsync("PATCH", path + "/composer", updates, { server });
        if (state !== current) return;
        if (result.ok) await read(server, sessionId);
        else {
            current.error = result.json?.message || result.error || `HTTP ${result.status}`;
            current.saving = false;
            page.Refresh();
        }
    }

    const page = ctx.AddSettingsPage({
        id: "rsh-token-saver",
        title: "Token Saver",
        entries: [...controls.map(([id, title]) => ({ id: "token-saver-" + id, title })),
            { id: "rsh-sampling", title: "Sampling" }],
        render(view) {
            const server = Servers.Current() || "local";
            const sessionId = Sessions.Routed()?.id;
            if (!sessionId) return ui.text("Open a session to change its Token Saver settings.", { wrap: true });
            if (state.server !== server || state.sessionId !== sessionId) {
                state = { server, sessionId };
                task.spawn(() => read(server, sessionId));
            }
            const value = state.value;
            const canChange = !state.saving && Server.CanWrite();
            const apply = (updates) => view.Handler(() => task.spawn(() => change(server, sessionId, updates)));
            return ui.col({ w: "full", gap: 12 }, [
                state.error ? ui.text(state.error, { wrap: true }) : null,
                !value ? state.error ? ui.button({
                    text: "Retry", onPress: view.Handler(() => task.spawn(() => read(server, sessionId))),
                }) : ui.text("Loading session settings…") : ui.settingsList({ title: "Current session" },
                    controls.map(([key, title]) => ui.settingsRow({
                        id: "token-saver-" + key, title,
                        description: key === "rtk" && !state.rtk ? "Requires RTK on the gateway" : undefined,
                    }, ui.button({
                        key: "rsh-token-saver-" + key,
                        text: value[key] === true ? "On" : "Off",
                        disabled: state.saving === true || !Server.CanWrite() || (key === "rtk" && !state.rtk),
                        onPress: apply({ [key]: value[key] !== true }),
                    })))),
                value ? ui.settingsList({ title: "Sampling" }, [
                    ui.row({ gap: 6, wrap: true }, [
                        ["default", "Model default"], ["precise", "Precise"], ["balanced", "Balanced"], ["creative", "Creative"],
                    ].map(([preset, label]) => ui.button({
                        key: "rsh-sampling-" + preset, text: label,
                        variant: !value.samplingProfile && (value.sampling ?? "default") === preset ? "primary" : "neutral",
                        disabled: !canChange, onPress: apply({ sampling: preset, samplingProfile: null }),
                    }))),
                    labeledField({ key: "rsh-sampling-temperature", label: "Temperature (0–2)", editor: temperature }),
                    labeledField({ key: "rsh-sampling-top-p", label: "Top P (0–1)", editor: topP }),
                    ui.button({ key: "rsh-sampling-custom", text: "Save custom sampling", disabled: !canChange,
                        onPress: view.Handler(() => {
                            const tempText = temperature.Text().trim();
                            const topText = topP.Text().trim();
                            const temp = Number(tempText);
                            const probability = Number(topText);
                            if (!tempText || !topText || !Number.isFinite(temp) || !Number.isFinite(probability) ||
                                temp < 0 || temp > 2 || probability < 0 || probability > 1) {
                                state.error = "Enter a temperature from 0 to 2 and a Top P from 0 to 1.";
                                page.Refresh();
                                return;
                            }
                            task.spawn(() => change(server, sessionId, { samplingProfile: { temperature: temp, topP: probability } }));
                        }),
                    }),
                ]) : null,
                state.project?.editable ? ui.settingsRow({
                    id: "project-instructions", title: "Ignore external instruction files for this project",
                }, ui.button({
                    key: "rsh-project-instructions", text: state.project.ignore ? "On" : "Off",
                    disabled: state.saving === true || !Server.CanWrite(),
                    onPress: apply({ project: !state.project.ignore }),
                })) : null,
            ]);
        },
    });
    ctx.AddCommand({
        id: "rsh.token-saver", title: "RSH: Token Saver", requiresSession: true,
        run: () => Layout.OpenSettings("rsh-token-saver"),
    });
};
