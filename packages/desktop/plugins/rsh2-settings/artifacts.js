const ui = require("@opencode/ui");
const { field: labeledField } = require("./labeled-field.js");

const join = (parent, name) => parent === "" ? name : parent + "/" + name;
const validName = (name) => name && name !== "." && name !== ".." && !/[\/\\\u0000-\u001f]/.test(name);
const checked = (result) => {
    if (!result.ok) throw new Error(result.error || "Could not update workspace");
};

exports.mount = (ctx) => {
    const Workspace = ctx.GetService("Workspace");
    const Sessions = ctx.GetService("Sessions");
    const Servers = ctx.GetService("Servers");
    const System = ctx.GetService("System");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const input = ctx.CreateEditor("");
    const Composer = ctx.GetService("Composer");
    const Images = ctx.GetService("Images");
    const location = () => {
        const session = Sessions.Routed();
        return session?.directory ? session : { directory: Composer.Directory(), serverId: Servers.Current() || "local" };
    };
    let state;

    const absolute = (current, path) => join(current.directory, path);
    const active = (current) => {
        const session = location();
        return state === current && session?.id === current.sessionId &&
            session.serverId === current.server && session.directory === current.directory &&
            Servers.Endpoint(current.server)?.sameMachine === true;
    };
    function requireActive(current) {
        if (!active(current)) throw new Error("The active workspace changed.");
    }

    async function run(current, work) {
        if (!active(current) || current.busy) return;
        current.busy = true;
        current.error = undefined;
        panel.Refresh();
        try {
            await work();
        } catch (error) {
            current.error = error.message || String(error);
        } finally {
            current.busy = false;
            if (state === current) panel.Refresh();
        }
    }

    async function list(current, folder = current.folder) {
        requireActive(current);
        const path = absolute(current, folder);
        const status = await Workspace.StatAsync(path);
        if (!status.exists || !status.isDir) throw new Error("This folder is unavailable in the active workspace.");
        requireActive(current);
        const rows = await Workspace.ListDirAsync(path);
        if (!active(current)) return;
        current.folder = folder;
        current.rows = rows.filter((entry) => validName(entry.name));
        current.selected = current.rows.find((entry) => entry.path === current.selected?.path);
    }

    async function copy(current, entry, from, to, budget, depth = 0) {
        requireActive(current);
        if (depth > 32 || --budget.entries < 0 || (budget.bytes -= entry.size) < 0) {
            throw new Error("This copy exceeds the file, size, or directory depth limit.");
        }
        if (!entry.isDir) {
            const bytes = await Workspace.ReadBytesAsync(absolute(current, from));
            if (bytes == null || bytes.length > entry.size) throw new Error("Could not read the file safely: " + entry.name);
            requireActive(current);
            checked(await Workspace.WriteFileAsync(absolute(current, to), bytes));
            return;
        }
        checked(await Workspace.CreateDirAsync(absolute(current, to)));
        requireActive(current);
        const entries = await Workspace.ListDirAsync(absolute(current, from));
        if (entries.length >= 10000) throw new Error("This folder exceeds the listing limit.");
        for (const child of entries) {
            if (!validName(child.name)) throw new Error("The folder contains an unsupported file name.");
            await copy(current, child, join(from, child.name), join(to, child.name), budget, depth + 1);
        }
    }

    async function paste(current) {
        const { item, moving } = current.clipboard;
        const to = join(current.folder, item.name);
        if (to === item.path || to.startsWith(item.path + "/")) {
            throw new Error("Choose a destination outside the source.");
        }
        if (moving) {
            checked(await Workspace.RenameFileAsync(absolute(current, item.path), absolute(current, to)));
            current.clipboard = undefined;
        } else {
            const staging = join(current.folder, ".rsh-copy-" + System.RandomId());
            checked(await Workspace.CreateDirAsync(absolute(current, staging)));
            try {
                const staged = join(staging, item.name);
                await copy(current, item, item.path, staged, { entries: 2000, bytes: 128 * 1024 * 1024 });
                requireActive(current);
                checked(await Workspace.RenameFileAsync(absolute(current, staged), absolute(current, to)));
            } finally {
                if (active(current)) checked(await Workspace.DeleteFileAsync(absolute(current, staging), { recursive: true }));
            }
        }
        await list(current);
    }

    let viewHandle;
    const panel = { Refresh: () => viewHandle?.Refresh() };
    function render(view, props, handle) {
            viewHandle = handle;
            const session = location();
            if (!session?.directory || (props?.sessionId && session.id !== props.sessionId) || !Servers.Endpoint(session.serverId)?.sameMachine) {
                return ui.text("Select a local project to browse its artifacts.", { wrap: true });
            }
            if (state?.directory !== session.directory || state?.server !== session.serverId || state?.sessionId !== session.id) {
                const current = state = {
                    directory: session.directory, sessionId: session.id, server: session.serverId, folder: "", rows: [],
                };
                task.spawn(() => run(current, () => list(current)));
            }
            const current = state;
            const button = (key, text, action, disabled = false) => ui.button({
                key: "rsh-artifacts-" + key, text, disabled: disabled || current.busy,
                onPress: view.Handler(() => task.spawn(() => run(current, action))),
            });
            const selected = current.selected;
            return ui.col({ w: "full", h: "full", gap: 8, pad: 12, scrollY: true }, [
                ui.text(current.folder || current.directory, { wrap: true }),
                ui.row({ gap: 6, wrap: true }, [
                    button("up", "Up", () => list(current, current.folder.split("/").slice(0, -1).join("/")), !current.folder),
                    button("refresh", "Refresh", () => list(current)),
                    button("paste", "Paste", () => paste(current), !current.clipboard),
                ]),
                labeledField({ key: "rsh-artifacts-name", label: "New folder or file name", editor: input, w: "full", maxW: 280 }),
                ui.row({ gap: 6, wrap: true }, [
                    button("mkdir", "New folder", async () => {
                        const name = input.Text().trim();
                        if (!validName(name)) throw new Error("Enter a single folder name.");
                        checked(await Workspace.CreateDirAsync(absolute(current, join(current.folder, name))));
                        input.SetText("");
                        await list(current);
                    }),
                    button("rename", "Rename selected", async () => {
                        const name = input.Text().trim();
                        if (!validName(name)) throw new Error("Enter a single file or folder name.");
                        checked(await Workspace.RenameFileAsync(absolute(current, selected.path),
                            absolute(current, join(current.folder, name))));
                        input.SetText("");
                        await list(current);
                    }, !selected),
                ]),
                selected ? ui.settingsList({ title: selected.name }, [
                    ui.row({ gap: 6, wrap: true }, [
                        selected.isDir || current.sessionId ? button("open", selected.isDir ? "Open folder" : "Open in editor", () => selected.isDir ?
                            list(current, selected.path) : Workspace.OpenFile(current.sessionId, selected.path, { preview: true })) : null,
                        !selected.isDir ? button("quick-look", "Quick Look", () =>
                            Workspace.OpenIn("rsh-quick-look", absolute(current, selected.path))) : null,
                        button("reveal", "Reveal", async () => {
                            const path = absolute(current, selected.path);
                            if (!(await Workspace.StatAsync(path)).exists) throw new Error("The path is unavailable.");
                            requireActive(current);
                            System.Reveal(path);
                        }),
                        button("copy", "Copy", () => { current.clipboard = { item: selected, moving: false }; }),
                        button("cut", "Cut", () => { current.clipboard = { item: selected, moving: true }; }),
                        button("delete", "Delete", async () => {
                            const yes = await Dialog.ConfirmAsync({ title: "Delete " + selected.name + "?",
                                body: selected.isDir ? "This deletes the folder and its contents." : "This deletes the file.",
                                confirmLabel: "Delete", destructive: true });
                            if (!yes) return;
                            requireActive(current);
                            checked(await Workspace.DeleteFileAsync(absolute(current, selected.path), { recursive: selected.isDir }));
                            await list(current);
                        }),
                    ]),
                ]) : null,
                current.preview && current.preview.path === selected?.path && current.preview?.image
                    ? ui.image({ image: current.preview.image, w: "full", h: 270, fit: "contain" }) : null,
                current.preview && current.preview.path === selected?.path && current.preview?.text !== undefined
                    ? ui.text(current.preview.text, { wrap: true, selectable: true, mono: true }) : null,
                current.clipboard ? ui.text((current.clipboard.moving ? "Cut: " : "Copied: ") + current.clipboard.item.name) : null,
                current.error ? ui.text(current.error, { wrap: true }) : null,
                current.busy ? ui.text("Working…") : current.rows.length === 0 ? ui.text("No files or folders") : null,
                ...current.rows.map((item) => ui.settingsRow({
                    id: "artifact-" + item.path, title: item.name, description: item.isDir ? "Folder" : item.size + " bytes",
                }, button("select-" + item.path, selected?.path === item.path ? "Selected" : "Select", async () => {
                    current.selected = item;
                    current.preview = undefined;
                    if (item.isDir || item.size > 8 * 1024 * 1024) return;
                    const path = absolute(current, item.path);
                    if (/\.(png|jpe?g|gif|webp|svg|bmp|tiff?)$/i.test(item.name)) {
                        current.preview = { path: item.path, image: Images.LoadWorkspace(path, { maxSize: 1024 }) };
                    } else if (item.size <= 128 * 1024) {
                        const result = await Workspace.ReadFileAsync(path);
                        if (active(current) && current.selected === item && result.text !== undefined && !result.text.includes("\0")) {
                            current.preview = { path: item.path, text: result.text };
                        }
                    }
                }))),
            ]);
    }
    const sessionPanel = ctx.AddPanel({
        id: "artifacts", title: "Artifacts", icon: "file",
        mobile: { title: "Artifacts", order: 60, kind: "menu", icon: "file" },
        render: (view, props) => render(view, props, sessionPanel),
    });
    const projectPage = ctx.AddSettingsPage({
        id: "rsh-project-artifacts", title: "Artifacts", entries: [{ id: "artifacts", title: "Artifacts" }],
        render: (view) => render(view, undefined, projectPage),
    });
    ctx.AddCommand({ id: "rsh.artifacts", title: "RSH: Artifacts", run: () => {
        if (Sessions.Routed()?.id) Layout.OpenPanel("artifacts");
        else Layout.OpenSettings("rsh-project-artifacts");
    } });
};
