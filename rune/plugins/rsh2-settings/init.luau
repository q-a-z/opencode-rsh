--!strict
local plugin = require("@opencode/plugin")
local ui = require("@opencode/ui")
local providers = require("@self/providers")
local usage = require("@self/usage")
local trajectory = require("@self/trajectory")
local audit = require("@self/audit")
local memories = require("@self/memories")
local memorySettings = require("@self/memory-settings")
local dreaming = require("@self/dreaming")
local agentRoles = require("@self/agent-roles")
local contextControl = require("@self/context-control")
local codeMap = require("@self/code-map")
local configEditor = require("@self/config-editor")
local themes = require("@self/themes")
local policies = require("@self/policies")

return plugin.defineWindow(function(ctx)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Dialog = ctx:GetService("Dialog")
    local Layout = ctx:GetService("Layout")
    local editor = ctx:CreateEditor("")
    local changed = ctx:CreateSignal()

    type Prompt = { id: string, default: string, override: string? }
    type State =
        { tag: "idle" }
        | { tag: "loading", server: string }
        | { tag: "failed", server: string, message: string }
        | { tag: "ready", server: string, entries: { Prompt } }
    type Draft = { server: string, prompt: Prompt, tag: "editing" | "saving", error: string? }
    local state: State = { tag = "idle" }
    local draft: Draft? = nil
    local configPath = "/api/experimental/config"

    local function promptTitle(id: string): string
        if id == "policy" then return "System" end
        if id == "system" then return "Harness" end
        return id
    end

    local function active(): string
        return Servers:Current() or "local"
    end

    local function refresh(server: string)
        local pending = { tag = "loading", server = server } :: State
        state = pending
        changed:Fire()
        local result = Server:RequestAsync("GET", "/api/experimental/prompt", nil, { server = server })
        if state ~= pending then return end
        if result.ok and type(result.json) == "table" then
            local entries: { Prompt } = {}
            for _, item in result.json do
                if type(item.id) == "string" and type(item.default) == "string" then
                    table.insert(entries, {
                        id = item.id, default = item.default,
                        override = if type(item.override) == "string" then item.override else nil,
                    })
                end
            end
            state = { tag = "ready", server = server, entries = entries }
        else
            state = { tag = "failed", server = server, message = result.error or `HTTP {result.status}` }
        end
        changed:Fire()
    end

    local function save(reset: boolean)
        local opened = draft
        if not opened or opened.tag ~= "editing" or not Server:CanWrite() then return end
        opened.tag, opened.error = "saving", nil
        changed:Fire()
        -- Rune's data bridge encodes nonfinite numbers as JSON null, and omits nil table entries.
        local value = if reset then 0 / 0 else editor:Text()
        local res = Server:RequestAsync("PATCH", configPath, { prompts = { [opened.prompt.id] = value } }, { server = opened.server })
        if draft ~= opened then return end
        if not res.ok then
            opened.tag, opened.error = "editing", res.error or `HTTP {res.status}`
            changed:Fire()
            return
        end
        draft = nil
        editor:SetText("")
        Dialog:Close()
        refresh(opened.server)
    end

    ctx:AddDialog({
        id = "prompt-editor",
        title = "Edit system prompt",
        size = "x-large",
        render = function(view)
            local form = draft
            if not form then return nil end
            local busy = form.tag == "saving"
            return ui.col({ w = "full", h = "full" }, {
                ui.dialogHeader({ title = "Edit system prompt", description = promptTitle(form.prompt.id), hideClose = true }),
                ui.col({ w = "full", px = 16, grow = 1, shrink = true, minH = 0 }, {
                    ui.field({
                        key = "rsh2-prompt-value", w = "full", grow = 1, shrink = true, minH = 0,
                        editor = editor, multiline = true, mono = true, disabled = busy,
                    }),
                }),
                ui.col({ w = "full", pad = 16, gap = 10 }, {
                    ui.text(form.error or "Reset restores the bundled prompt.", { color = "text-weak", wrap = true }),
                    ui.row({ w = "full", gap = 8, justify = "end" }, {
                        ui.button({ key = "rsh2-prompt-reset", text = "Reset", disabled = busy or form.prompt.override == nil,
                            onPress = view:Handler(function() save(true) end) }),
                        ui.button({ key = "rsh2-prompt-cancel", text = "Cancel", disabled = busy,
                            onPress = view:Handler(function() draft = nil; editor:SetText(""); Dialog:Close() end) }),
                        ui.button({ key = "rsh2-prompt-save", text = "Save", variant = "primary", disabled = busy,
                            onPress = view:Handler(function() save(false) end) }),
                    }),
                }),
            })
        end,
    })

    local page = ctx:AddSettingsPage({
        id = "rsh2-prompts",
        title = "Prompts",
        description = "View and edit system prompts on the connected rsh2 server.",
        entries = {{ id = "rsh2-prompt-list", title = "System prompts", keywords = "prompt override reset system" }},
        render = function(view)
            local server = active()
            if state.tag == "idle" or state.server ~= server then
                state = { tag = "loading", server = server }
                task.spawn(function() refresh(server) end)
            end
            local snapshot = state
            if snapshot.tag == "loading" then return ui.text("Loading system prompts…") end
            local rows: { UiNode } = {}
            if snapshot.tag == "ready" then
                for _, prompt in snapshot.entries do
                    table.insert(rows, ui.settingsRow({
                        id = "rsh2-prompt-" .. prompt.id, title = promptTitle(prompt.id),
                        description = if prompt.override then "Modified" else "Default",
                    }, ui.button({
                        key = "rsh2-edit-" .. prompt.id, text = "Edit",
                        disabled = not Server:CanWrite(),
                        onPress = view:Handler(function()
                            draft = { tag = "editing", prompt = prompt, server = server }
                            editor:SetText(prompt.override or prompt.default)
                            Dialog:Open("prompt-editor")
                        end),
                    })))
                end
            elseif snapshot.tag == "failed" then
                table.insert(rows, ui.text(snapshot.message, { wrap = true }))
            end
            -- A settingsList child is a row of the card: the list pads its sides, draws a hairline after every
            -- entry and lets each fill its width (`features/settings/src/lib.rs:708`), so a bare button there
            -- stretches across the card under the rows' separator. Actions go below the card, like the memory pages.
            return ui.col({ w = "full", gap = 14 }, {
                ui.settingsList({ title = "System prompts" }, rows),
                ui.row({ gap = 8, wrap = true }, {
                    ui.button({ key = "rsh2-prompt-refresh", text = "Refresh", onPress = view:Handler(function() refresh(server) end) }),
                }),
            })
        end,
    })
    changed:Connect(function() page:Refresh() end)
    ctx:AddCommand({ id = "rsh2.prompts", title = "rsh2: Open Prompts", run = function() Layout:OpenSettings("rsh2-prompts") end })
    providers.mount(ctx)
    usage.mount(ctx)
    trajectory.mount(ctx)
    audit.mount(ctx)
    memories.mount(ctx)
    memorySettings.mount(ctx)
    dreaming.mount(ctx)
    agentRoles.mount(ctx)
    policies.mount(ctx)
    configEditor.mount(ctx)
    themes.mount(ctx)
    codeMap.mount(ctx)
    contextControl.mount(ctx)
end)
