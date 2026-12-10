--!strict
local ui = require("@opencode/ui")
local presets = require("./theme-presets")
local tokens = require("./theme-tokens")

type ThemeRecord = { id: string, name: string, light: { [string]: string }, dark: { [string]: string } }
type Draft = { id: string?, name: string, base: ThemeRecord?, light: { [string]: Editor }, dark: { [string]: Editor } }

local function valid(value: string): boolean
    return value:match("^#%x%x%x%x%x%x$") ~= nil or value:match("^#%x%x%x%x%x%x%x%x$") ~= nil
end

local function slug(name: string): string
    local value = name:lower():gsub("[^a-z0-9]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
    return if value == "" then "theme" else value
end

local function mount(ctx: WindowContext)
    local Store = ctx:GetService("Store")
    local Theme = ctx:GetService("Theme")
    local signal = ctx:CreateSignal()
    local saved = Store:Value("custom-themes", { items = {} :: { ThemeRecord } })
    local nameField = ctx:CreateEditor("")
    local draft: Draft? = nil
    local mode: "light" | "dark" = "dark"
    local problem: string? = nil
    local handles: { [string]: Contribution } = {}
    local registeredCustom: { [string]: ThemeRecord } = {}

    local function register(record: ThemeRecord)
        local existing = handles[record.id]
        if existing then existing:Withdraw() end
        handles[record.id] = ctx:AddTheme({
            id = record.id, name = record.name,
            light = { overrides = record.light }, dark = { overrides = record.dark },
        })
    end

    local function same(a: ThemeRecord, b: ThemeRecord): boolean
        if a.name ~= b.name then return false end
        for key, value in a.light do if b.light[key] ~= value then return false end end
        for key, value in b.light do if a.light[key] ~= value then return false end end
        for key, value in a.dark do if b.dark[key] ~= value then return false end end
        for key, value in b.dark do if a.dark[key] ~= value then return false end end
        return true
    end

    local function syncCustom()
        local present: { [string]: boolean } = {}
        for _, record in saved:Get().items do
            present[record.id] = true
            local previous = registeredCustom[record.id]
            if not previous or not same(previous, record) then
                register(record)
                registeredCustom[record.id] = record
            end
        end
        for id in registeredCustom do
            if not present[id] then
                local handle = handles[id]
                if handle then handle:Withdraw(); handles[id] = nil end
                registeredCustom[id] = nil
            end
        end
    end

    for _, record in presets do register(record) end
    syncCustom()

    local function all(): { ThemeRecord }
        local result: { ThemeRecord } = {}
        for _, record in presets do table.insert(result, record) end
        for _, record in saved:Get().items do table.insert(result, record) end
        return result
    end

    local function open(record: ThemeRecord?, custom: boolean)
        local light: { [string]: Editor } = {}
        local dark: { [string]: Editor } = {}
        for _, item in tokens do
            local token = item.id
            light[token] = ctx:CreateEditor(if record then record.light[token] or "" else "")
            dark[token] = ctx:CreateEditor(if record then record.dark[token] or "" else "")
        end
        draft = {
            id = if custom and record then record.id else nil,
            name = if record then (if custom then record.name else record.name .. " Copy") else "New theme",
            base = record,
            light = light, dark = dark,
        }
        nameField:SetText((draft :: Draft).name)
        mode, problem = "dark", nil
        signal:Fire()
    end

    local function save()
        local current = draft
        if not current then return end
        local name = nameField:Text():gsub("^%s+", ""):gsub("%s+$", "")
        if name == "" then problem = "Enter a theme name."; signal:Fire(); return end
        local light: { [string]: string } = {}
        local dark: { [string]: string } = {}
        if current.base then
            for key, value in current.base.light do light[key] = value end
            for key, value in current.base.dark do dark[key] = value end
        end
        for _, entry in tokens do
            local token = entry.id
            for _, item in { { fields = current.light, output = light, label = "Light" }, { fields = current.dark, output = dark, label = "Dark" } } do
                local value = item.fields[token]:Text():gsub("^%s+", ""):gsub("%s+$", "")
                if value ~= "" then
                    if not valid(value) then
                        problem = item.label .. " · " .. token .. ": use #RRGGBB or #RRGGBBAA."
                        signal:Fire()
                        return
                    end
                    item.output[token] = value:lower()
                else
                    item.output[token] = nil
                end
            end
        end
        local items: { ThemeRecord } = {}
        for _, item in saved:Get().items do table.insert(items, item) end
        local id = current.id
        if not id then
            local occupied: { [string]: boolean } = {}
            for _, item in all() do occupied[item.id] = true end
            id = slug(name)
            local suffix = 2
            while occupied[id] do id = slug(name) .. "-" .. tostring(suffix); suffix += 1 end
        end
        local record: ThemeRecord = { id = id, name = name, light = light, dark = dark }
        local replaced = false
        for index, item in items do
            if item.id == id then items[index] = record; replaced = true; break end
        end
        if not replaced then table.insert(items, record) end
        saved:Set({ items = items })
        syncCustom()
        draft, problem = nil, nil
        signal:Fire()
    end

    local function remove(id: string)
        if Theme:Current().id == "rsh2-settings:" .. id then
            problem = "Choose another active theme in Appearance before deleting this one."
            signal:Fire()
            return
        end
        local items: { ThemeRecord } = {}
        for _, item in saved:Get().items do
            if item.id ~= id then table.insert(items, item) end
        end
        saved:Set({ items = items })
        syncCustom()
        signal:Fire()
    end

    local page = ctx:AddSettingsPage({
        id = "rsh2-themes", title = "Theme Editor",
        page = "appearance",
        description = "Create themes and edit the main light and dark colours.",
        entries = { { id = "rsh2-theme-presets", title = "Themes", keywords = "ZCode Claude Codex Warm Ash Cloud Light custom color palette" } },
        render = function(view: View): UiNode
            local current = draft
            if not current then
                local rows: { UiNode } = {}
                for _, record in all() do
                    local isCustom = false
                    for _, item in saved:Get().items do
                        if item.id == record.id then isCustom = true; break end
                    end
                    table.insert(rows, ui.settingsRow({ id = "rsh2-theme-" .. record.id, title = record.name,
                        description = if isCustom then "Custom theme" else "Built-in palette · edit a copy" },
                        ui.row({ gap = 8 }, {
                            ui.button({ key = "rsh2-theme-edit-" .. record.id, text = if isCustom then "Edit" else "Duplicate",
                                onPress = view:Handler(function() open(record, isCustom) end) }),
                            if isCustom then ui.button({ key = "rsh2-theme-delete-" .. record.id, text = "Delete",
                                onPress = view:Handler(function() remove(record.id) end) }) else nil,
                        })))
                end
                return ui.col({ w = "full", gap = 12 }, {
                    ui.row({ w = "full", justify = "end", gap = 8 }, {
                        ui.button({ key = "rsh2-theme-new", text = "New theme", variant = "primary",
                            onPress = view:Handler(function() open(nil, false) end) }),
                    }),
                    if problem then ui.text(problem, { color = "status-danger", wrap = true }) else nil,
                    ui.settingsList({ title = "Theme editor" }, rows),
                })
            end

            local fields = if mode == "dark" then current.dark else current.light
            return ui.col({ w = "full", gap = 12 }, {
                ui.row({ w = "full", gap = 8, wrap = true }, {
                    ui.field({ key = "rsh2-theme-name", label = "Theme name", editor = nameField, w = 240 }),
                    ui.select({ key = "rsh2-theme-mode", label = "Scheme", value = mode,
                        options = { { value = "light", label = "Light" }, { value = "dark", label = "Dark" } },
                        onChange = view:Handler(function(event: any)
                            if event.value == "light" or event.value == "dark" then mode = event.value; signal:Fire() end
                        end) }),
                }),
                ui.text("Main colours · Empty fields inherit OpenCode's default.", { color = "text-weak" }),
                ui.virtualList({ key = "rsh2-theme-token-list", w = "full", h = 400,
                    count = #tokens, estimatedRowHeight = 46, version = mode,
                    rowKey = function(index: number) return tokens[index].id end,
                    renderRow = function(index: number): UiNode
                        local entry = tokens[index]
                        local token = entry.id
                        local editor = fields[token]
                        local value = editor:Text()
                        return ui.row({ key = "rsh2-theme-token-" .. token, w = "full", h = 44, gap = 8, align = "center" }, {
                            ui.text(entry.label, { w = 280, size = 12 }),
                            ui.box({ w = 18, h = 18, radius = 4, border = "border-base", borderWidth = 1,
                                fill = if valid(value) then value else "surface-1" }),
                            ui.field({ key = "rsh2-theme-value-" .. mode .. "-" .. token, editor = editor,
                                placeholder = "Inherited", w = 150, mono = true }),
                            ui.button({ key = "rsh2-theme-reset-" .. mode .. "-" .. token, text = "Reset",
                                onPress = view:Handler(function() editor:SetText("") end) }),
                        })
                    end,
                }),
                if problem then ui.text(problem, { color = "status-danger", wrap = true }) else nil,
                ui.row({ w = "full", justify = "end", gap = 8 }, {
                    ui.button({ key = "rsh2-theme-cancel", text = "Cancel", onPress = view:Handler(function()
                        draft, problem = nil, nil; signal:Fire()
                    end) }),
                    ui.button({ key = "rsh2-theme-save", text = "Save theme", variant = "primary",
                        onPress = view:Handler(save) }),
                }),
            })
        end,
    })
    signal:Connect(function() page:Refresh() end)
    saved.Changed:Connect(function() syncCustom(); page:Refresh() end)
end

return { mount = mount }
