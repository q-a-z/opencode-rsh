--!strict
local ui = require("@opencode/ui")
local endpoint = "/api/experimental/rsh/memory/dreaming"
type ModelRef = { providerID: string, modelID: string }
type Settings = { enabled: boolean, intervalMinutes: number, model: ModelRef? }
type Status = { settings: Settings, state: string, nextRun: number, pending: number, error: string? }
type Proposal = { id: string, kind: string, origin: string, explanation: string, state: string, left: string?, right: string?, pinned: boolean, knowledgeType: string?, knowledge: string? }
type Loaded = { status: Status, rows: { Proposal } }

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Layout = ctx:GetService("Layout")
    local changed = ctx:CreateSignal()
    local interval = ctx:CreateEditor("0")
    local model = ctx:CreateEditor("")
    local selectedProject = "global"
    local projectOptions: { ui.UiSelectOption } = { { value = "global", label = "Global memories" } }
    local selectedServer: string? = nil
    local key = ""
    local active: Loaded? = nil
    local problem: string? = nil
    local pending = false
    local enabled = false
    local provider = ""
    local allowModel = false
    local approval: string? = nil
    local providers: { ui.UiSelectOption } = {}
    local models: { any } = {}
    local offset = 0

    local page = ctx:AddSettingsPage({
        id = "rsh-memory-dreaming",
        title = "Dreaming",
        render = function(view)
            local server = Servers:Current() or "local"
            if selectedServer ~= server then
                selectedServer, selectedProject = server, "global"
                projectOptions = { { value = "global", label = "Global memories" } }
            end
            local query = if selectedProject == "global" then "" else "?projectID=" .. Server:EncodeUri(selectedProject)
            local selection = server .. query
            local function call(method: HttpMethod, route: string, body: any?): ServerResponse
                return Server:RequestAsync(method, route, body, { server = server })
            end
            local function run(action: any?, reset: boolean)
                if pending then return end
                pending, problem = true, nil
                changed:Fire()
                if action then
                    local result = call("POST", endpoint .. query, action)
                    if selection ~= key then return end
                    if not result.ok then problem = result.error or "Could not update Dreaming." end
                end
                if not problem then
                    local status = call("GET", endpoint .. query, nil)
                    local rows = call("GET", endpoint .. "/review" .. query .. (if query == "" then "?" else "&") .. "offset=" .. tostring(offset), nil)
                    if selection ~= key then return end
                    if status.ok and rows.ok then
                        active = { status = status.json :: Status, rows = rows.json :: { Proposal } }
                        if reset then
                            local settings = (status.json :: Status).settings
                            enabled = settings.enabled
                            provider = if settings.model then settings.model.providerID else ""
                            model:SetText(if settings.model then settings.model.modelID else "")
                            interval:SetText(tostring(settings.intervalMinutes))
                            allowModel = settings.model ~= nil
                            local list = call("GET", "/api/provider", nil)
                            local catalog = call("GET", "/api/model", nil)
                            if selection ~= key then return end
                            providers = {}
                            if list.ok then
                                for _, entry in list.json.data or list.json do
                                    table.insert(providers, { value = entry.id, label = entry.name or entry.id })
                                end
                            end
                            models = if catalog.ok then (catalog.json.data or catalog.json) else {}
                            local projects = call("GET", "/api/project?archived=true", nil)
                            if selection ~= key then return end
                            projectOptions = { { value = "global", label = "Global memories" } }
                            if projects.ok then
                                for _, item in projects.json.data or projects.json do
                                    if type(item.id) == "string" and item.id ~= "global" then
                                        local name = if type(item.name) == "string" and item.name ~= "" then item.name
                                            elseif type(item.canonical) == "string" then item.canonical else item.id
                                        table.insert(projectOptions, { value = item.id, label = name })
                                    end
                                end
                            end
                            table.sort(projectOptions, function(a, b)
                                if a.value == "global" then return true end
                                if b.value == "global" then return false end
                                return a.label < b.label
                            end)
                        end
                    else
                        problem = (if not status.ok then status.error else rows.error) or "Dreaming is unavailable."
                    end
                end
                pending = false
                changed:Fire()
            end
            if key ~= selection then
                key, active, offset, approval, pending = selection, nil, 0, nil, false
                task.defer(function() if key == selection then run(nil, true) end end)
            end
            local disabled = pending or not Server:CanWrite()
            local function select(keyName: string, label: string, value: string, options: { ui.UiSelectOption }, change: (string) -> ()): UiNode
                return ui.select({ key = keyName, label = label, value = value, options = options, disabled = disabled,
                    onChange = view:Handler(function(event: any)
                        if type(event.value) == "string" then change(event.value); changed:Fire() end
                    end) })
            end
            local function scopeControl(): UiNode
                return ui.row({ gap = 12, align = "center", wrap = true }, {
                    ui.text("Memory scope", { weight = "semibold" }),
                    select("dream-scope", "Memory scope", selectedProject, projectOptions,
                        function(value) selectedProject = value end),
                })
            end
            local current = active
            if not current then
                return ui.col({ gap = 8 }, {
                    scopeControl(),
                    ui.text(problem or "Loading Dreaming…", { wrap = true }),
                    if problem then ui.button({ text = "Retry", onPress = view:Handler(function() run(nil, true) end) }) else nil,
                })
            end

            local options: { ui.UiSelectOption } = {}
            for _, item in models do
                if item.providerID == provider and type(item.id) == "string" then
                    table.insert(options, { value = item.id, label = item.name or item.id })
                end
            end
            local proposals: { UiNode } = {}
            for _, item in current.rows do
                local id, pinned = item.id, item.pinned
                local card: { UiNode } = {
                    ui.text((if item.kind == "knowledge" then "Knowledge · " .. (item.knowledgeType or "draft") else item.kind) .. " · " .. item.origin, { weight = "semibold" }),
                }
                if item.knowledge then table.insert(card, ui.text(item.knowledge, { wrap = true, weight = "semibold" })) end
                table.insert(card, ui.text(item.explanation, { wrap = true }))
                if item.left then table.insert(card, ui.text((if item.kind == "knowledge" then "Source 1: " else "") .. item.left, { wrap = true, color = "text-weak" })) end
                if item.right then table.insert(card, ui.text((if item.kind == "knowledge" then "Source 2: " else "") .. item.right, { wrap = true, color = "text-weak" })) end
                if item.state == "applied" then
                    table.insert(card, ui.button({ text = "Undo", disabled = disabled,
                        onPress = view:Handler(function() run({ _tag = "undo", id = id }, false) end) })
                    )
                else
                    table.insert(card, ui.row({ gap = 6, wrap = true }, {
                        ui.button({ text = if approval == id then "Confirm pinned change" else "Apply", disabled = disabled,
                            onPress = view:Handler(function()
                                if pinned and approval ~= id then approval = id; changed:Fire(); return end
                                approval = nil
                                run({ _tag = "apply", id = id, confirmPinned = pinned }, false)
                            end) }),
                        ui.button({ text = "Reject", disabled = disabled,
                            onPress = view:Handler(function() run({ _tag = "reject", id = id }, false) end) }),
                    }))
                end
                table.insert(proposals, ui.col({ key = "dream-proposal-" .. id, w = "full", gap = 5, pad = 12, radius = 8, fill = "surface-1" }, card))
            end
            local settingsRows: { UiNode } = {
                    ui.settingsRow({ id = "dream-enabled", title = "Enable Dreaming" }, ui.switch({
                        key = "dream-enable-switch", label = "Enable Dreaming", checked = enabled, disabled = disabled,
                        onChange = view:Handler(function() enabled = not enabled; changed:Fire() end),
                    })),
                    ui.settingsRow({ id = "dream-interval", title = "Interval in minutes", description = "Set 0 for manual runs." },
                        ui.field({ editor = interval, label = "Interval in minutes", w = 100, disabled = disabled })),
                    ui.settingsRow({ id = "dream-allow-model", title = "Model analysis and knowledge", description = "Uses the selected model to draft knowledge from memories in different sessions. Each draft needs approval before recall." },
                        ui.switch({ label = "Model analysis and knowledge", checked = allowModel, disabled = disabled or not enabled,
                            onChange = view:Handler(function() allowModel = not allowModel; changed:Fire() end) })),
            }
            if allowModel then
                table.insert(settingsRows, ui.settingsRow({ id = "dream-provider", title = "Provider" },
                    select("dream-provider-pick", "Provider", provider, providers, function(value) provider = value; model:SetText("") end)))
                if #options > 0 then table.insert(settingsRows, ui.settingsRow({ id = "dream-model", title = "Catalog model" },
                    select("dream-model-pick", "Model", model:Text(), options, function(value) model:SetText(value) end))) end
                table.insert(settingsRows, ui.settingsRow({ id = "dream-model-id", title = "Model ID" },
                    ui.field({ editor = model, label = "Model ID", w = 230, disabled = disabled })))
            end
            local content: { UiNode } = {
                scopeControl(),
                ui.settingsList({ title = "Settings" }, settingsRows),
                ui.row({ gap = 8, wrap = true }, {
                    ui.button({ key = "dream-save", text = "Save settings", variant = "primary", disabled = disabled, onPress = view:Handler(function()
                        local minutes = tonumber(interval:Text())
                        if not minutes or minutes % 1 ~= 0 or minutes < 0 or minutes > 10080 then
                            problem = "Enter an interval from 0 to 10,080 whole minutes."; changed:Fire(); return
                        end
                        if enabled and allowModel and (provider == "" or model:Text():match("^%s*$")) then
                            problem = "Choose a provider and model for Dreaming."; changed:Fire(); return
                        end
                        run({ _tag = "configure", settings = {
                            enabled = enabled, intervalMinutes = minutes,
                            model = if enabled and allowModel then { providerID = provider, modelID = model:Text() } else nil,
                        } }, true)
                    end) }),
                    ui.button({ key = "dream-start", text = "Run now", disabled = disabled or not current.status.settings.enabled or current.status.state == "running",
                        onPress = view:Handler(function() run({ _tag = "start" }, false) end) }),
                    ui.button({ key = "dream-cancel", text = "Cancel run", disabled = disabled or current.status.state ~= "running",
                        onPress = view:Handler(function() run({ _tag = "cancel" }, false) end) }),
                    ui.button({ key = "dream-refresh", text = "Refresh", disabled = pending, onPress = view:Handler(function() run(nil, false) end) }),
                }),
                ui.text(current.status.state .. " · " .. tostring(current.status.pending) .. " pending", { weight = "semibold" }),
            }
            if current.status.settings.enabled and current.status.settings.intervalMinutes > 0
                and current.status.state ~= "running" and current.status.nextRun > 0 then
                table.insert(content, ui.text("Next run · " .. (os.date("!%Y-%m-%d %H:%M UTC", math.floor(current.status.nextRun / 1000)) :: string),
                    { color = "text-weak" }))
            end
            if current.status.error then table.insert(content, ui.text(current.status.error, { wrap = true })) end
            if problem then table.insert(content, ui.text(problem, { wrap = true })) end
            table.insert(content, if #proposals == 0 then ui.text("No proposals to review.", { color = "text-weak" }) else ui.col({ gap = 6 }, proposals))
            if offset > 0 or #proposals == 40 then
                table.insert(content, ui.row({ gap = 8 }, {
                    ui.button({ text = "Previous", disabled = pending or offset == 0, onPress = view:Handler(function()
                        offset = math.max(0, offset - 40); run(nil, false)
                    end) }),
                    ui.button({ text = "Next", disabled = pending or #proposals < 40, onPress = view:Handler(function()
                        offset += 40; run(nil, false)
                    end) }),
                }))
            end
            return ui.col({ w = "full", gap = 12 }, content)
        end,
    })
    changed:Connect(function() page:Refresh() end)
    ctx:AddCommand({ id = "rsh.memory.dreaming", title = "RSH: Dreaming", run = function() Layout:OpenSettings("rsh-memory-dreaming") end })
end

return { mount = mount }
