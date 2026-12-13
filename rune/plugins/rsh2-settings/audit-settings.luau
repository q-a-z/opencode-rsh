--!strict
local ui = require("@opencode/ui")

type ModelRef = { providerID: string, id: string }
type Model = { id: string, name: string }
type Catalog = { providers: { ui.SelectOption }, models: { [string]: { Model } }, available: boolean }
type EditorState = {
    saved: ModelRef?,
    provider: string,
    model: string,
    separate: boolean,
    providerPicker: "closed" | "open",
    catalog: Catalog,
    notice: string?,
}
type State = { phase: "loading" } | { phase: "failed" } |
    { phase: "editing" | "saving", form: EditorState }

local endpoint = "/api/experimental/config/editor/global"

local function rows(response: any): { any }?
    if not response.ok or type(response.json) ~= "table" then return nil end
    return response.json.data or response.json
end

local function readCatalog(providers: { any }?, models: { any }?): Catalog
    local names: { [string]: string } = {}
    local groups: { [string]: { Model } } = {}
    local options: { ui.SelectOption } = {}
    for _, provider in providers or {} do
        if type(provider.id) == "string" and type(provider.name) == "string" then
            names[provider.id] = provider.name
        end
    end
    for _, model in models or {} do
        local provider, id = model.providerID, model.id
        if type(provider) ~= "string" or type(id) ~= "string" then continue end
        if groups[provider] == nil then
            groups[provider] = {}
            table.insert(options, { value = provider, label = names[provider] or provider })
        end
        table.insert(groups[provider], { id = id, name = model.name or id })
    end
    local function byName(a: string, b: string, aid: string, bid: string): boolean
        a, b = a:lower(), b:lower()
        return if a == b then aid < bid else a < b
    end
    table.sort(options, function(a, b) return byName(a.label, b.label, a.value, b.value) end)
    for _, group in groups do
        table.sort(group, function(a, b) return byName(a.name, b.name, a.id, b.id) end)
    end
    return { providers = options, models = groups, available = models ~= nil }
end

local function equal(a: ModelRef?, b: ModelRef?): boolean
    if a and b then return a.providerID == b.providerID and a.id == b.id end
    return a == b
end

local function mount(ctx: WindowContext, icon: IconName)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local changed = ctx:CreateSignal()
    local search = ctx:CreateEditor("")
    local bound: string? = nil
    local revision = 0
    local state: State = { phase = "loading" }

    local function load(server: string)
        revision += 1
        local generation = revision
        bound = server
        state = { phase = "loading" }
        search:SetText("")
        changed:Fire()
        task.spawn(function()
            local config = Server:RequestAsync("GET", endpoint, nil, { server = server })
            if revision ~= generation then return end
            local values = if config.ok and type(config.json) == "table" then config.json.values else nil
            if not values or type(values.audit) ~= "table" then
                state = { phase = "failed" }
                changed:Fire()
                return
            end
            local providers = rows(Server:RequestAsync("GET", "/api/provider", nil, { server = server }))
            local models = rows(Server:RequestAsync("GET", "/api/model", nil, { server = server }))
            if revision ~= generation then return end
            local saved: ModelRef? = values.audit.audit_model
            state = { phase = "editing", form = {
                saved = saved,
                provider = if saved then saved.providerID else "",
                model = if saved then saved.id else "",
                separate = saved ~= nil,
                providerPicker = if saved then "closed" else "open",
                catalog = readCatalog(providers, models),
            } }
            changed:Fire()
        end)
    end

    local settings = ctx:AddSettingsPage({
        id = "rsh2-audit", title = "Audit", icon = icon, description = "Choose which model reviews session evidence.",
        render = function(view)
            local server = Servers:Current() or "local"
            if bound ~= server then load(server) end
            local current = state
            if current.phase == "loading" then
                return ui.row({ gap = 8, align = "center" }, { ui.loader({ size = 14 }), ui.text("Loading Audit settings…") })
            elseif current.phase == "failed" then
                return ui.col({ gap = 8, align = "start" }, {
                    ui.text("Could not load Audit settings."),
                    ui.button({ text = "Retry", onPress = view:Handler(function() load(server) end) }),
                })
            end
            local form = current.form
            local disabled = current.phase == "saving" or not Server:CanWrite()
            local models = form.catalog.models[form.provider] or {}
            local selected: ModelRef? = if form.separate and form.model ~= "" then { providerID = form.provider, id = form.model } else nil
            local dirty = not equal(form.saved, selected)
            local function mode(key: string, title: string, description: string, separate: boolean): UiNode
                local picked = form.separate == separate
                return ui.option({
                    key = key, label = title, selected = picked, focusable = true, disabled = disabled,
                    direction = "row", w = "full", px = 12, py = 10, gap = 12, align = "center",
                    radius = 5, hover = "surface-hover", fill = if picked then "surface-selected" else nil,
                    onPress = view:Handler(function()
                        form.separate, form.notice = separate, nil
                        changed:Fire()
                    end),
                }, {
                    ui.col({ grow = 1, shrink = true, minW = 0, gap = 3 }, {
                        ui.text(title, { weight = "semibold", wrap = true }),
                        ui.text(description, { color = "text-base", wrap = true }),
                    }),
                    if picked then ui.icon("check", { size = 16 }) else nil,
                })
            end
            local body: { UiNode } = {
                ui.listbox({ w = "full", pad = 4, gap = 3, radius = 8, border = "border-base",
                    fill = "surface-1", label = "Audit model source", focusGroup = true }, {
                    mode("rsh-audit-mode-session", "Session model", "Use the model selected in each session.", false),
                    mode("rsh-audit-mode-separate", "Dedicated model", "Use the same model for all audits on this gateway.", true),
                }),
            }
            if form.separate then
                local query = search:Text():match("^%s*(.-)%s*$"):lower()
                local matches: { UiNode } = {}
                local pickedName = form.model
                for _, model in models do
                    local picked = form.model == model.id
                    if picked then pickedName = model.name end
                    if query ~= "" and not model.name:lower():find(query, 1, true) and not model.id:lower():find(query, 1, true) then continue end
                    table.insert(matches, ui.option({
                        key = "rsh-audit-model-" .. model.id, label = model.name, selected = picked,
                        direction = "row", h = 32, w = "full", px = 8, gap = 8, align = "center",
                        radius = 4, hover = "surface-hover", fill = if picked then "surface-selected" else nil,
                        focusable = true, disabled = disabled,
                        onPress = view:Handler(function()
                            form.model, form.notice = model.id, nil
                            changed:Fire()
                        end),
                    }, {
                        ui.text(model.name, { grow = 1, shrink = true, minW = 0, truncate = true }),
                        if picked then ui.icon("check", { size = 14 }) else nil,
                    }))
                end
                local providerName = if form.provider ~= "" then form.provider else "Select a provider"
                local providerRows: { UiNode } = {}
                for _, option in form.catalog.providers do
                    local picked = option.value == form.provider
                    if picked then providerName = option.label end
                    if form.providerPicker == "closed" then continue end
                    table.insert(providerRows, ui.option({
                        key = "rsh-audit-provider-" .. option.value, label = option.label, selected = picked,
                        direction = "row", w = "full", h = 32, px = 8, gap = 8, align = "center",
                        radius = 4, hover = "surface-hover", focusable = true, disabled = disabled,
                        fill = if picked then "surface-selected" else nil,
                        onPress = view:Handler(function()
                            form.providerPicker = "closed"
                            if not picked then
                                form.provider, form.model, form.notice = option.value, "", nil
                                search:SetText("")
                            end
                            changed:Fire()
                        end),
                    }, {
                        ui.text(option.label, { grow = 1, shrink = true, minW = 0, truncate = true }),
                        if picked then ui.icon("check", { size = 14 }) else nil,
                    }))
                end
                table.insert(body, ui.col({ w = "full", gap = 8 }, {
                    ui.text("Provider", { weight = "semibold" }),
                    if #form.catalog.providers > 0 then ui.row({
                        key = "rsh-audit-provider-trigger", role = "button", label = providerName, focusable = true,
                        w = "full", h = 34, px = 10, gap = 8, align = "center", radius = 6, border = "border-base",
                        fill = "surface-1", hover = "surface-hover", disabled = disabled,
                        onPress = view:Handler(function()
                            form.providerPicker = if form.providerPicker == "open" then "closed" else "open"
                            changed:Fire()
                        end),
                    }, {
                        ui.text(providerName, { grow = 1, shrink = true, minW = 0, truncate = true }),
                        ui.icon(if form.providerPicker == "open" then "chevron-up" else "chevron-down", { size = 14 }),
                    }) else nil,
                    if #providerRows > 0 then ui.listbox({
                        key = "rsh-audit-provider-options", label = "Available providers", w = "full",
                        h = math.min(#providerRows * 32 + 8, 168), pad = 4, scrollY = true, focusGroup = true,
                        border = "border-base", radius = 6, fill = "surface-1",
                    }, providerRows) else nil,
                    if not form.catalog.available then ui.text("Could not load the model catalog.", { wrap = true })
                        elseif #form.catalog.providers == 0 then ui.text("No providers with available models.", { wrap = true }) else nil,
                    if form.provider ~= "" then ui.col({ w = "full", gap = 8, pt = 6 }, {
                        ui.text("Model", { weight = "semibold" }),
                        ui.field({ key = "rsh-audit-search", label = "Search models", editor = search, w = "full",
                            placeholder = "Search by name or model ID", disabled = disabled or #models == 0 }),
                        if #matches > 0 then ui.listbox({
                            key = "rsh-audit-results", label = "Available models", w = "full",
                            h = math.min(#matches * 32 + 8, 200), pad = 4, scrollY = true, focusGroup = true,
                            border = "border-base", radius = 6, fill = "surface-1",
                        }, matches) else ui.text(if #models == 0 then "No available models from this provider."
                            else "No models match your search.", { wrap = true, color = "text-weak" }),
                        if selected then ui.text("Selected · " .. pickedName, { wrap = true, color = "text-weak" }) else nil,
                    }) else nil,
                }))
            end
            table.insert(body, ui.row({ w = "full", align = "center", justify = "end", gap = 10, wrap = true }, {
                if form.notice then ui.text(form.notice, { wrap = true, grow = 1, shrink = true, minW = 0 }) else nil,
                ui.button({
                    key = "rsh-audit-settings-save", text = "Save settings", variant = "primary",
                    disabled = disabled or not dirty or (form.separate and selected == nil),
                    loading = current.phase == "saving",
                    onPress = view:Handler(function()
                        if state ~= current or (Servers:Current() or "local") ~= server then return end
                        local generation = revision
                        state, form.notice = { phase = "saving", form = form }, nil
                        changed:Fire()
                        local payload = if selected then { section = "audit", values = { audit_model = selected } }
                            else { section = "audit", text = "{}" }
                        local response = Server:RequestAsync("PUT", endpoint .. "/section", payload, { server = server })
                        if generation ~= revision then return end
                        local json = if type(response.json) == "table" then response.json else nil
                        if response.ok and json and not json.error then
                            form.saved, form.notice = selected, "Settings saved"
                        else
                            form.notice = if json and type(json.error) == "string" then json.error else "Could not save Audit settings."
                        end
                        state = { phase = "editing", form = form }
                        changed:Fire()
                    end),
                }),
            }))
            return ui.col({ w = "full", maxW = 540, gap = 14 }, body)
        end,
    })
    search.Changed:Connect(function() changed:Fire() end)
    changed:Connect(function() settings:Refresh() end)
end

return { mount = mount }
