const ui = require("@opencode/ui");
const { presets, tokens } = require("./theme-presets.js");

const valid = (value) => /^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(value);
const slug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "theme";

exports.mount = (ctx) => {
    const saved = ctx.GetService("Store").Value("custom-themes", { items: [] });
    const theme = ctx.GetService("Theme");
    const dialog = ctx.GetService("Dialog");
    const layout = ctx.GetService("Layout");
    const name = ctx.CreateEditor("");
    const registered = new Map();
    const editors = Object.fromEntries(["dark", "light"].map((mode) =>
        [mode, new Map(tokens.map((token) => [token.id, ctx.CreateEditor("")]))]));
    let draft;
    let problem;

    function sync() {
        const present = new Set();
        for (const record of [...presets, ...saved.Get().items]) {
            if (!record?.id || !record.name || !record.light || !record.dark || present.has(record.id)) continue;
            present.add(record.id);
            const previous = registered.get(record.id);
            const version = JSON.stringify(record);
            if (previous?.version === version) continue;
            previous?.handle.Withdraw();
            const handle = ctx.AddTheme({
                id: record.id, name: record.name,
                light: { overrides: record.light }, dark: { overrides: record.dark },
            });
            registered.set(record.id, { handle, version });
        }
        for (const [id, previous] of registered) {
            if (present.has(id)) continue;
            previous.handle.Withdraw();
            registered.delete(id);
        }
    }

    function start(base, custom = false) {
        draft = { id: custom ? base.id : undefined, base, mode: "dark" };
        name.SetText(base ? (custom ? base.name : base.name + " Copy") : "New theme");
        for (const mode of ["dark", "light"]) {
            for (const [token, editor] of editors[mode]) editor.SetText(base?.[mode]?.[token] ?? "");
        }
        dialog.Open("rsh-theme-edit");
    }

    function save() {
        const label = name.Text().trim();
        try {
            if (!label) throw new Error("Enter a theme name.");
            const schemes = {};
            for (const mode of ["light", "dark"]) {
                const palette = { ...draft.base?.[mode] };
                for (const [token, editor] of editors[mode]) {
                    const value = editor.Text().trim();
                    if (!value) delete palette[token];
                    else if (valid(value)) palette[token] = value.toLowerCase();
                    else throw new Error(`${mode === "light" ? "Light" : "Dark"} · ${token}: use #RRGGBB or #RRGGBBAA.`);
                }
                schemes[mode] = palette;
            }
            const items = saved.Get().items;
            let id = draft.id ?? slug(label);
            if (!draft.id) {
                for (let suffix = 2; registered.has(id); suffix++) id = slug(label) + "-" + suffix;
            }
            saved.Set({ items: [...items.filter((record) => record.id !== id), { id, name: label, ...schemes }] });
            sync();
            draft = undefined;
            problem = undefined;
            dialog.Close();
            page.Refresh();
        } catch (error) {
            draft.error = error.message || String(error);
            editor.Refresh();
        }
    }

    const page = ctx.AddSettingsPage({
        id: "rsh2-themes", title: "Theme Editor",
        entries: [{ id: "rsh2-theme-presets", title: "Theme presets and custom palettes" }],
        render(view) {
            const custom = saved.Get().items;
            const rows = (items, editable) => items.map((record) => ui.settingsRow({
                id: "rsh-theme-" + record.id, title: record.name,
            }, ui.row({ gap: 6, wrap: true }, [
                ui.button({ key: "rsh-theme-edit-" + record.id, text: editable ? "Edit" : "Duplicate",
                    onPress: view.Handler(() => start(record, editable)) }),
                editable ? ui.button({ text: "Delete", onPress: view.Handler(() => task.spawn(async () => {
                    if (theme.Current().id === "rsh2-settings:" + record.id) {
                        problem = "Choose another theme in Appearance before deleting this one.";
                        page.Refresh();
                        return;
                    }
                    if (!(await dialog.ConfirmAsync({ title: "Delete theme?", body: record.name, destructive: true }))) return;
                    if (theme.Current().id === "rsh2-settings:" + record.id) {
                        problem = "Choose another theme in Appearance before deleting this one.";
                        page.Refresh();
                        return;
                    }
                    saved.Set({ items: saved.Get().items.filter((entry) => entry.id !== record.id) });
                    sync();
                    problem = undefined;
                    page.Refresh();
                })) }) : null,
            ])));
            return ui.col({ gap: 12 }, [
                ui.row({ w: "full", justify: "end" }, [
                    ui.button({ key: "rsh-theme-new", text: "New theme", variant: "primary", onPress: view.Handler(() => start()) }),
                ]),
                problem ? ui.text(problem, { wrap: true }) : null,
                ui.settingsList({ title: "Presets" }, rows(presets, false)),
                custom.length ? ui.settingsList({ title: "Custom themes" }, rows(custom, true)) : null,
            ]);
        },
    });
    const editor = ctx.AddDialog({
        id: "rsh-theme-edit", title: "Theme editor", size: "large",
        render(view) {
            if (!draft) return null;
            const mode = draft.mode;
            return ui.col({ w: "full", h: "full", gap: 10, pad: 12 }, [
                ui.dialogHeader({ title: "Theme editor" }),
                ui.row({ gap: 8, wrap: true }, [
                    ui.col({ w: 240, gap: 4 }, [
                        ui.text("Theme name"),
                        ui.field({ key: "rsh-theme-name", label: "Theme name", editor: name, w: "full" }),
                    ]),
                    ui.col({ gap: 4 }, [
                        ui.text("Scheme"),
                        ui.select({ key: "rsh-theme-scheme", label: "Scheme", value: mode, h: 28,
                            options: [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }],
                            onChange: view.Handler(({ value }) => { draft.mode = value; editor.Refresh(); }) }),
                    ]),
                ]),
                ui.virtualList({ key: "rsh-theme-colors", w: "full", grow: 1, shrink: true, minH: 0,
                    count: tokens.length, estimatedRowHeight: 44, version: mode,
                    rowKey: (index) => tokens[index].id,
                    renderRow: (index) => {
                        const token = tokens[index];
                        const field = editors[mode].get(token.id);
                        const value = field.Text();
                        return ui.row({ key: "rsh-theme-row-" + token.id, w: "full", h: 44, gap: 8, align: "center" }, [
                            ui.text(token.label, { w: 210, shrink: true, minW: 0, size: 12, wrap: true }),
                            ui.box({ w: 18, h: 18, radius: 4, border: "border-base", borderWidth: 1,
                                fill: valid(value) ? value : "surface-1" }),
                            ui.field({ key: "rsh-theme-value-" + mode + "-" + token.id, label: token.label,
                                editor: field, placeholder: "Inherited", mono: true, w: 160, shrink: true, minW: 80 }),
                            ui.button({ text: "Reset", onPress: view.Handler(() => { field.SetText(""); editor.Refresh(); }) }),
                        ]);
                    },
                }),
                draft.error ? ui.text(draft.error, { wrap: true }) : null,
                ui.row({ gap: 8, justify: "end" }, [
                    ui.button({ text: "Cancel", onPress: view.Handler(() => { draft = undefined; dialog.Close(); }) }),
                    ui.button({ key: "rsh-theme-save", text: "Save theme", variant: "primary", onPress: view.Handler(save) }),
                ]),
            ]);
        },
    });
    sync();
    saved.Changed.Connect(() => { sync(); page.Refresh(); });
    ctx.AddCommand({ id: "rsh.themes", title: "RSH: Theme Editor", run: () => layout.OpenSettings("rsh2-themes") });
};
