--!strict
local ui = require("@opencode/ui")

local packages = {
    responses = "@opencode/ai/providers/openai-compatible-responses",
    completions = "@opencode/ai/providers/openai-compatible",
    anthropic = "@opencode/ai/providers/anthropic-compatible",
}
local modes = {
    { value = "responses", label = "OpenAI Responses" },
    { value = "completions", label = "OpenAI Chat Completions" },
    { value = "anthropic", label = "Anthropic Messages" },
}
local clientProfiles = {
    { id = "aider", label = "Aider", mode = "completions" },
    { id = "claude-code", label = "Claude Code", mode = "anthropic" },
    { id = "cline", label = "Cline", mode = "completions" },
    { id = "codex", label = "Codex", mode = "responses" },
    { id = "continue", label = "Continue", mode = "completions" },
    { id = "copilot-cli", label = "Copilot CLI", mode = "completions" },
    { id = "crush", label = "Crush", mode = "completions" },
    { id = "goose", label = "Goose", mode = "completions" },
    { id = "hermes", label = "Hermes", mode = "completions" },
    { id = "kilo", label = "Kilo Code", mode = "completions" },
    { id = "kimi", label = "Kimi", mode = "completions" },
    { id = "kimi-code", label = "Kimi Code", mode = "completions" },
    { id = "nanoclaw", label = "NanoClaw · Claude", mode = "anthropic" },
    { id = "nanoclaw-codex", label = "NanoClaw · Codex", mode = "responses" },
    { id = "nanoclaw-opencode", label = "NanoClaw · OpenCode", mode = "completions" },
    { id = "openclaw", label = "OpenClaw", mode = "completions" },
    { id = "opencode", label = "OpenCode", mode = "completions" },
    { id = "openhands", label = "OpenHands", mode = "completions" },
    { id = "pi", label = "Pi", mode = "completions" },
    { id = "qwen", label = "Qwen Code", mode = "completions" },
    { id = "zcode", label = "ZCode", mode = "completions" },
}

local function modeName(value: string): string
    for _, item in modes do
        if item.value == value then return item.label end
    end
    return value
end

local function trimmed(value: string): string
    return (value:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function modeFor(packageName: string?): string?
    if packageName == nil or packageName == packages.responses then return "responses" end
    if packageName == packages.anthropic then return "anthropic" end
    if packageName == packages.completions then return "completions" end
    return nil
end

local function idFrom(name: string, occupied: { [string]: any }): string
    local base = name:lower():gsub("[^a-z0-9]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
    if base == "" then base = "custom" end
    local id = base
    local suffix = 2
    while occupied[id] do
        id = base .. "-" .. tostring(suffix)
        suffix += 1
    end
    return id
end

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Dialog = ctx:GetService("Dialog")
    local Popover = ctx:GetService("Popover")
    local Composer = ctx:GetService("Composer")
    local Layout = ctx:GetService("Layout")
    local nameField = ctx:CreateEditor("")
    local urlField = ctx:CreateEditor("")
    local keyField = ctx:CreateEditor("")
    local modelField = ctx:CreateEditor("")
    local modelSearch = ctx:CreateEditor("")
    local titleSearch = ctx:CreateEditor("")
    local signal = ctx:CreateSignal()
    local configPath = "/api/experimental/config"
    local status = ""
    local current: { [string]: any } = {}
    local listed: { [string]: any } = {}
    local catalogModels: { any } = {}
    local titleModel = ""
    local loadedServer: string? = nil
    local phase: "idle" | "reading" | "writing" = "idle"
    local id: string? = nil
    local formServer = "local"
    local formDirectory: string? = nil
    local mode = "responses"
    local originalMode: string? = nil
    local originalURL = ""
    local originalPackage = ""
    local headerRows: { { key: number, name: Editor, value: Editor } } = {}
    local originalHeaders: { [string]: string } = {}
    local headerCounter = 0
    local profilePicker: "closed" | "open" = "closed"
    local remote: { any } = {}
    local custom: { [string]: any } = {}
    local selected: { [string]: any } = {}
    local importSource: string? = nil
    local importEntries: { any } = {}
    local importSelected: { [string]: boolean } = {}

    local function active(): string
        return Servers:Current() or "local"
    end

    local function call(method: HttpMethod, path: string, body: any?, server: string, directory: string?): any
        return Server:RequestAsync(method, path, body, { server = server, directory = directory })
    end

    local function message(res: any): string
        return res.error or `HTTP {res.status}`
    end

    local function refresh(server: string)
        if phase ~= "idle" then return end
        phase, loadedServer, status = "reading", server, ""
        signal:Fire()
        local result = call("GET", "/api/config", nil, server, nil)
        local directory = Composer:Directory()
        local catalog = call("GET", "/api/provider", nil, server, directory)
        local models = call("GET", "/api/model", nil, server, directory)
        local documents = if result.ok and type(result.json) == "table" then result.json else nil
        current = {}
        titleModel = ""
        for _, entry in documents or {} do
            if entry.type == "directory" then break end
            local title = if entry.info and entry.info.agents then entry.info.agents.title else nil
            if title and type(title.model) == "string" then
                titleModel = title.model
            elseif title and type(title.model) == "table" and title.model.providerID and title.model.model then
                titleModel = title.model.providerID .. "/" .. title.model.model
                    .. (if title.model.variant then "#" .. title.model.variant else "")
            end
            if type(entry.info) == "table" and type(entry.info.providers) == "table" then
                for providerId, provider in entry.info.providers do
                    local merged = current[providerId] or { settings = {}, models = {}, headers = {} }
                    for key, value in provider do
                        if key == "settings" or key == "models" or key == "headers" then
                            for name, item in value do merged[key][name] = item end
                        else
                            merged[key] = value
                        end
                    end
                    current[providerId] = merged
                end
            end
        end
        listed = {}
        local data = if catalog.ok and type(catalog.json) == "table" then (catalog.json.data or catalog.json) else {}
        for _, provider in data do
            if type(provider) == "table" and type(provider.id) == "string" then listed[provider.id] = provider end
        end
        catalogModels = if models.ok and type(models.json) == "table" then (models.json.data or models.json) else {}
        if not documents then status = "Could not load providers: " .. message(result) end
        phase = "idle"
        signal:Fire()
    end

    local function update(body: any, server: string): any
        return call("PATCH", configPath, { providers = body }, server, nil)
    end

    local function done(text: string)
        phase, status = "idle", text
        signal:Fire()
    end

    local function addHeader(name: string, value: string)
        headerCounter += 1
        table.insert(headerRows, { key = headerCounter, name = ctx:CreateEditor(name), value = ctx:CreateEditor(value) })
    end

    local function setHeader(name: string, value: string)
        local folded = name:lower()
        for _, row in headerRows do
            if trimmed(row.name:Text()):lower() == folded then
                row.value:SetText(value)
                return
            end
        end
        addHeader(name, value)
    end

    local function applyClientProfile(label: string, protocol: string)
        if phase ~= "idle" or not Server:CanWrite() then return end
        mode = protocol
        setHeader("Content-Type", "application/json")
        setHeader("Accept", "application/json, text/event-stream")
        profilePicker = "closed"
        status = label .. " · " .. modeName(protocol) .. " applied to draft"
        signal:Fire()
    end

    local function open(providerId: string?, provider: any?)
        id, formServer, formDirectory = providerId, active(), Composer:Directory()
        nameField:SetText(if provider then provider.name or providerId or "" else "")
        originalURL = if provider and provider.settings then provider.settings.baseURL or "" else ""
        originalPackage = if provider then provider.package or "" else ""
        urlField:SetText(originalURL)
        keyField:SetText("")
        modelField:SetText("")
        originalMode = modeFor(if provider then provider.package else nil)
        mode, status = originalMode or "", ""
        headerRows, originalHeaders, headerCounter = {}, {}, 0
        profilePicker = "closed"
        if provider and type(provider.headers) == "table" then
            local names: { string } = {}
            for name, value in provider.headers do
                if type(name) == "string" and type(value) == "string" then
                    originalHeaders[name] = value
                    table.insert(names, name)
                end
            end
            table.sort(names)
            for _, name in names do
                addHeader(name, originalHeaders[name])
            end
        end
        Dialog:Open("provider")
    end

    local function save()
        if phase ~= "idle" or not Server:CanWrite() then return end
        local name, url, key = trimmed(nameField:Text()), trimmed(urlField:Text()), trimmed(keyField:Text())
        if not id and (name == "" or url == "") then
            done("Enter a name and a base URL.")
            return
        end
        if url ~= "" and not url:match("^https?://[^%s/]+") then
            done("Enter a valid HTTP(S) URL.")
            return
        end
        local occupied = table.clone(listed)
        for providerId in current do occupied[providerId] = true end
        local newId = id or idFrom(name, occupied)
        local headers: { [string]: any } = {}
        local desired: { [string]: string } = {}
        local seen: { [string]: boolean } = {}
        for _, row in headerRows do
            local headerName = trimmed(row.name:Text())
            local value = row.value:Text()
            if headerName == "" or not headerName:match("^[!#$%%&'*+.^_`|~%w-]+$") or value:find("[\r\n]") then
                done("Enter a valid header name and a single-line value.")
                return
            end
            local folded = headerName:lower()
            if seen[folded] then done("Header names must be unique."); return end
            seen[folded] = true
            desired[headerName] = value
        end
        for oldName in originalHeaders do
            if desired[oldName] == nil then headers[oldName] = 0 / 0 end
        end
        for headerName, value in desired do
            if originalHeaders[headerName] ~= value then headers[headerName] = value end
        end
        phase = "writing"
        signal:Fire()
        local patch: { [string]: any } = {}
        if not id then
            patch.name = name
            patch.package = packages[mode]
            patch.settings = { baseURL = url }
        else
            if mode ~= originalMode and mode ~= "" then patch.package = packages[mode] end
            if url ~= originalURL then patch.settings = { baseURL = if url == "" then 0 / 0 else url } end
        end
        if next(headers) then patch.headers = headers end
        if next(patch) == nil and key == "" then Dialog:Close(); return end
        local res = if next(patch) then update({ [newId] = patch }, formServer) else { ok = true }
        if not res.ok then done(message(res)); return end
        id = newId
        if key ~= "" then
            local integration = listed[newId]
            local path = "/api/integration/" .. Server:EncodeUri(if integration then integration.integrationID or newId else newId)
            if not current[newId] then
                -- Config reload publishes the integration asynchronously on each Location.
                for attempt = 1, 12 do
                    local ready = call("GET", path, nil, formServer, formDirectory)
                    if ready.ok or ready.status ~= 404 then break end
                    if attempt < 12 then task.wait(0.25) end
                end
            end
            local auth = call("POST", path .. "/connect/key", { key = key }, formServer, formDirectory)
            if not auth.ok then done("Provider saved. Key was not saved: " .. message(auth)); return end
        end
        keyField:SetText("")
        phase = "idle"
        Dialog:Close()
        refresh(formServer)
        done("Provider saved.")
    end

    local function probe(providerId: string)
        if phase ~= "idle" or not Server:CanWrite() then return end
        local server, directory = active(), Composer:Directory()
        phase = "writing"
        signal:Fire()
        local result = call("POST", "/api/experimental/provider/test", {
            providerID = providerId,
        }, server, directory)
        if not result.ok or type(result.json) ~= "table" then done(message(result)); return end
        done(if result.json.ok then "Connection successful." else (result.json.error or "Connection failed."))
    end

    local function previewImport(source: string)
        if phase ~= "idle" then return end
        importSource, importEntries, importSelected, status = source, {}, {}, ""
        phase = "reading"
        signal:Fire()
        local res = call("GET", "/api/experimental/config/provider-import/" .. source, nil, active(), nil)
        if not res.ok or type(res.json) ~= "table" then done(message(res)); return end
        importEntries = res.json
        for _, entry in importEntries do
            if not entry.exists then importSelected[entry.id] = true end
        end
        done(if #importEntries == 0 then "No importable providers found in this source." else "")
    end

    local function applyImport()
        if not importSource or phase ~= "idle" or not Server:CanWrite() then return end
        local ids: { string } = {}
        for _, entry in importEntries do
            if importSelected[entry.id] and not entry.exists then table.insert(ids, entry.id) end
        end
        if #ids == 0 then done("Select at least one provider."); return end
        phase = "writing"
        signal:Fire()
        local res = call("POST", "/api/experimental/config/provider-import/" .. importSource,
            { ids = ids }, active(), nil)
        if not res.ok then done(message(res)); return end
        phase = "idle"
        Dialog:Close()
        refresh(active())
        done("Providers imported.")
    end

    local function openModels(providerId: string)
        id, formServer, formDirectory = providerId, active(), Composer:Directory()
        remote, custom, selected, status = {}, {}, {}, ""
        modelSearch:SetText("")
        modelField:SetText("")
        phase = "reading"
        Dialog:Open("models")
        local result = call("POST", "/api/experimental/provider/models", { providerID = providerId }, formServer, formDirectory)
        if not result.ok or type(result.json) ~= "table" then done(message(result)); return end
        remote = result.json.models or {}
        table.sort(remote, function(a, b) return a.id < b.id end)
        done(if #remote == 0 then "The provider returned no models." else "")
    end

    local function addModels()
        if not id or phase ~= "idle" or not Server:CanWrite() then return end
        local providerId = id
        local existing = current[providerId]
        local entries: { [string]: any } = {}
        for modelId, model in selected do
            if existing and existing.models and existing.models[modelId] ~= nil then continue end
            entries[modelId] = {
                name = model.name or modelId,
                capabilities = {
                    input = if model.vision then {"text", "image"} else {"text"},
                    output = {"text"},
                    reasoning = if model.reasoning then { supported = true } else nil,
                },
                limit = if model.context then { context = model.context } else nil,
            }
        end
        if next(entries) == nil then return end
        phase = "writing"
        signal:Fire()
        local res = update({ [providerId] = { models = entries } }, formServer)
        phase = "idle"
        if not res.ok then done(message(res)); return end
        Dialog:Close()
        refresh(formServer)
        done("Models added.")
    end

    local function remove(providerId: string, modelId: string?)
        if phase ~= "idle" or not Server:CanWrite() then return end
        local server = active()
        if not Dialog:ConfirmAsync({
            title = if modelId then "Remove model?" else "Remove provider?",
            body = modelId or providerId, confirmLabel = "Remove", destructive = true,
        }) then return end
        if phase ~= "idle" or server ~= active() then return end
        phase = "writing"
        signal:Fire()
        local null = 0 / 0
        local res = update(if modelId then { [providerId] = { models = { [modelId] = null } } }
                           else { [providerId] = null }, server)
        phase = "idle"
        if not res.ok then done(message(res)); return end
        refresh(server)
        done(if modelId then "Model removed." else "Provider removed.")
    end

    local function setTitleModel(value: string, close: boolean)
        if phase ~= "idle" or not Server:CanWrite() then return end
        local server = active()
        phase = "writing"
        signal:Fire()
        local res = call("PATCH", configPath, { agents = { title = {
            model = if value == "" then 0 / 0 else value,
        } } }, server, nil)
        if not res.ok then done(message(res)); return end
        if active() == server then titleModel = value end
        if close then Dialog:Close() end
        done("")
    end

    ctx:AddDialog({
        id = "title-model",
        title = "Title model",
        size = "large",
        render = function(view: View)
            local query = trimmed(titleSearch:Text()):lower()
            local rows: { UiNode } = {}
            local function choice(key: string, label: string)
                if query ~= "" and not label:lower():find(query, 1, true) and not key:lower():find(query, 1, true) then return end
                table.insert(rows, ui.button({ key = "rsh2-title-select-" .. key,
                    text = label, w = "full", disabled = phase ~= "idle",
                    onPress = view:Handler(function() setTitleModel(key, true) end) }))
            end
            for _, model in catalogModels do
                if model.experimental and model.experimental.speed then continue end
                local key = model.providerID .. "/" .. model.id
                local provider = listed[model.providerID]
                local label = (if provider then provider.name else model.providerID) .. " / " .. (model.name or model.id)
                choice(key, label)
                for _, variant in model.variants or {} do
                    choice(key .. "#" .. variant.id, label .. " · " .. variant.id)
                end
            end
            return ui.col({ w = "full", h = "full" }, {
                ui.dialogHeader({ title = "Title model", hideClose = true }),
                ui.col({ w = "full", px = 16, grow = 1, shrink = true, minH = 0, gap = 8 }, {
                    ui.field({ key = "rsh2-title-model-search", editor = titleSearch, w = "full", placeholder = "Search models" }),
                    ui.col({ key = "rsh2-title-model-list", w = "full", grow = 1, shrink = true, minH = 0, scrollY = true, gap = 4 }, rows),
                }),
                ui.col({ w = "full", pad = 16, gap = 8 }, {
                    if status ~= "" then ui.text(status, { wrap = true }) else nil,
                    ui.row({ w = "full", justify = "end" }, {
                        ui.button({ key = "rsh2-title-model-cancel", text = "Cancel", disabled = phase ~= "idle",
                            onPress = view:Handler(function() Dialog:Close() end) }),
                    }),
                }),
            })
        end,
    })
    titleSearch.Changed:Connect(function() signal:Fire() end)

    ctx:AddDialog({
        id = "models",
        title = "Add models",
        size = "large",
        render = function(view: View)
            local busy = phase ~= "idle"
            local query = trimmed(modelSearch:Text()):lower()
            local configured: { [string]: boolean } = {}
            for modelId in (id and current[id] and current[id].models) or {} do configured[modelId] = true end
            for _, model in catalogModels do
                if model.providerID == id then configured[model.id] = true end
            end
            local rows: { UiNode } = {}
            local function item(model: any)
                local modelId = model.id
                local name = model.name or modelId
                if query ~= "" and not modelId:lower():find(query, 1, true) and not name:lower():find(query, 1, true) then return end
                table.insert(rows, ui.checkbox({
                    key = "rsh2-add-model-" .. modelId, text = name .. " · " .. modelId,
                    disabled = busy or configured[modelId], checked = configured[modelId] or selected[modelId] ~= nil,
                    onChange = view:Handler(function(event)
                        selected[modelId] = if event.checked then model else nil
                        signal:Fire()
                    end),
                }))
            end
            for _, model in remote do item(model) end
            for _, model in custom do item(model) end
            local function addCustom()
                local modelId = trimmed(modelField:Text())
                if modelId == "" or configured[modelId] then return end
                local existing = nil
                for _, model in remote do if model.id == modelId then existing = model; break end end
                if not existing then
                    custom[modelId] = { id = modelId }
                end
                selected[modelId] = existing or custom[modelId]
                modelField:SetText("")
                signal:Fire()
            end
            return ui.col({ w = "full", h = "full" }, {
                ui.dialogHeader({ title = "Add models", description = id, hideClose = true }),
                ui.col({ w = "full", px = 16, grow = 1, shrink = true, minH = 0, gap = 10 }, {
                    ui.field({ key = "rsh2-model-search", editor = modelSearch, w = "full", placeholder = "Search models" }),
                    ui.row({ gap = 8, w = "full" }, {
                        ui.field({ key = "rsh2-model-id", editor = modelField, grow = 1, placeholder = "Custom model ID", disabled = busy }),
                        ui.button({ key = "rsh2-add-model-id", text = "Add custom model", disabled = busy, onPress = view:Handler(addCustom) }),
                    }),
                    ui.col({ key = "rsh2-remote-models", w = "full", grow = 1, shrink = true, minH = 0, scrollY = true, gap = 6 }, rows),
                }),
                ui.col({ w = "full", pad = 16, gap = 8 }, {
                    if status ~= "" then ui.text(status, { wrap = true }) else nil,
                    ui.row({ w = "full", gap = 8, justify = "end" }, {
                        ui.button({ key = "rsh2-models-cancel", text = "Cancel", disabled = busy,
                            onPress = view:Handler(function() Dialog:Close() end) }),
                        ui.button({ key = "rsh2-models-save", text = "Add selected models", variant = "primary",
                            disabled = busy or next(selected) == nil, onPress = view:Handler(addModels) }),
                    }),
                }),
            })
        end,
    })
    modelSearch.Changed:Connect(function() signal:Fire() end)

    ctx:AddPopover({
        id = "provider-mode",
        title = "API mode",
        render = function(view: View)
            local choices: { UiNode } = {}
            for _, item in modes do
                table.insert(choices, ui.option({
                    key = "rsh2-mode-" .. item.value, label = item.label, selected = mode == item.value,
                    direction = "row", w = "full", h = 30, px = 10, gap = 8, radius = 4,
                    align = "center", hover = "surface-hover",
                    onPress = view:Handler(function()
                        mode = item.value
                        signal:Fire()
                        Popover:Close()
                    end),
                }, {
                    ui.text(item.label, { grow = 1 }),
                    if mode == item.value then ui.icon("check", { size = 14 }) else nil,
                }))
            end
            return ui.listbox({ w = 448, pad = 4, radius = 8, fill = "surface-1",
                border = "border-base", shadow = "floating", label = "API mode", focusGroup = true }, choices)
        end,
    })

    ctx:AddDialog({
        id = "provider",
        title = "Configure provider",
        size = "tall",
        render = function(view: View)
            local busy = phase ~= "idle"
            local function field(key: string, label: string, editor: Editor, placeholder: string?, secure: boolean?)
                return ui.col({ w = "full", gap = 6 }, {
                    ui.text(label, { weight = "medium" }),
                    ui.field({ key = key, label = label, editor = editor, placeholder = placeholder,
                        w = "full", size = "large", secure = secure, disabled = busy }),
                })
            end
            local fields: { UiNode } = {}
            if not id then
                table.insert(fields, field("rsh2-provider-name", "Name", nameField))
            end
            table.insert(fields, field("rsh2-provider-url", "Base URL", urlField, "https://provider.example/v1"))
            table.insert(fields, field("rsh2-provider-key", "API key", keyField, "Optional", true))
            local modeLabel = if mode == "" then originalPackage else modeName(mode)
            table.insert(fields, ui.col({ w = "full", gap = 6 }, {
                ui.text("API mode", { weight = "medium" }),
                ui.row({ key = "rsh2-provider-mode-trigger", role = "button", label = "API mode, " .. modeLabel,
                    w = "full", h = 32, px = 8, align = "center", gap = 8, radius = 6,
                    border = "border-base", hover = "surface-hover", focusable = true, disabled = busy,
                    onPress = view:Handler(function()
                        Popover:Toggle({ id = "provider-mode", anchorKey = "rsh2-provider-mode-trigger",
                            triggerKey = "rsh2-provider-mode-trigger", side = "bottom", align = "start", gap = 4 })
                    end),
                }, { ui.text(modeLabel, { grow = 1 }), ui.icon("chevron-down", { size = 16 }) }),
            }))
            table.insert(fields, ui.col({ w = "full", gap = 8 }, {
                ui.row({ w = "full", align = "center", gap = 6, wrap = true }, {
                    ui.text("Headers", { weight = "medium", grow = 1 }),
                    ui.button({ key = "rsh2-provider-client-profiles", text = "Client profiles",
                        variant = "ghost-muted", pressed = profilePicker == "open", disabled = busy or not Server:CanWrite(),
                        onPress = view:Handler(function()
                            profilePicker = if profilePicker == "open" then "closed" else "open"
                            signal:Fire()
                        end) }),
                    ui.button({ key = "rsh2-provider-add-header", text = "Add header", variant = "ghost-muted",
                        disabled = busy, onPress = view:Handler(function()
                            addHeader("", "")
                            signal:Fire()
                        end) }),
                }),
                if profilePicker == "open" then ui.col({ w = "full", gap = 6, pad = 8, radius = 6, border = "border-base" }, {
                    ui.text("Choose a profile to set its API mode, Content-Type and Accept.", { color = "text-base", wrap = true }),
                    ui.row({ w = "full", gap = 6, wrap = true }, (function(): { UiNode }
                        local choices: { UiNode } = {}
                        for _, profile in clientProfiles do
                            table.insert(choices, ui.button({
                                key = "rsh2-client-profile-" .. profile.id, text = profile.label,
                                size = "small", variant = "outline", help = modeName(profile.mode), disabled = busy,
                                onPress = view:Handler(function() applyClientProfile(profile.label, profile.mode) end),
                            }))
                        end
                        return choices
                    end)()),
                }) else nil,
                ui.col({ w = "full", gap = 8 }, (function(): { UiNode }
                    local rows: { UiNode } = {}
                    for index, row in headerRows do
                        table.insert(rows, ui.row({ key = "rsh2-provider-header-" .. tostring(row.key), w = "full", gap = 8, align = "center" }, {
                            ui.field({ key = "rsh2-provider-header-name-" .. tostring(row.key), label = "Header name",
                                editor = row.name, placeholder = "Header name", grow = 1, disabled = busy }),
                            ui.field({ key = "rsh2-provider-header-value-" .. tostring(row.key), label = "Header value",
                                editor = row.value, placeholder = "Value", grow = 2, disabled = busy }),
                            ui.iconButton({ key = "rsh2-provider-remove-header-" .. tostring(row.key), icon = "trash",
                                label = "Remove header", variant = "ghost-muted", disabled = busy,
                                onPress = view:Handler(function() table.remove(headerRows, index); signal:Fire() end) }),
                        }))
                    end
                    return rows
                end)()),
            }))
            if status ~= "" then table.insert(fields, ui.text(status, { wrap = true, color = "text-weak" })) end
            return ui.col({ w = "full", shrink = true, minH = 0 }, {
                ui.dialogHeader({ title = if id then "Edit " .. nameField:Text() else "Add custom provider", hideClose = true }),
                ui.divider(),
                ui.col({ key = "rsh2-provider-form-scroll", w = "full", px = 16, pt = 16, pb = 8,
                    gap = 16, scrollY = true, shrink = true, minH = 0 }, fields),
                ui.row({ w = "full", pad = 16, gap = 8, justify = "end" }, {
                    ui.button({ key = "rsh2-provider-close", text = "Cancel", variant = "ghost", autofocus = true, disabled = busy,
                        onPress = view:Handler(function() keyField:SetText(""); Dialog:Close() end) }),
                    ui.button({ key = "rsh2-provider-save", text = "Save", variant = "neutral", disabled = busy,
                        onPress = view:Handler(save) }),
                }),
            })
        end,
    })

    ctx:AddDialog({
        id = "provider-import",
        title = "Import providers",
        size = "tall",
        render = function(view: View)
            local sourceButtons: { UiNode } = {}
            for _, source in { "opencode", "zcode", "pi", "openclaw", "hermes" } do
                table.insert(sourceButtons, ui.button({ key = "rsh2-import-source-" .. source,
                    text = source, variant = if importSource == source then "neutral" else "ghost-muted",
                    disabled = phase ~= "idle", onPress = view:Handler(function() previewImport(source) end) }))
            end
            local rows: { UiNode } = {}
            for _, entry in importEntries do
                local chosen = importSelected[entry.id] == true
                table.insert(rows, ui.row({ key = "rsh2-import-entry-" .. entry.id, w = "full", gap = 8, align = "center" }, {
                    ui.button({ key = "rsh2-import-toggle-" .. entry.id, text = if entry.exists then "Exists" else (if chosen then "✓" else "○"),
                        variant = "ghost-muted", disabled = entry.exists or phase ~= "idle",
                        onPress = view:Handler(function() importSelected[entry.id] = not chosen; signal:Fire() end) }),
                    ui.col({ grow = 1, shrink = true }, {
                        ui.text(entry.name, { weight = "medium", truncate = true }),
                        ui.text(entry.id .. " · " .. tostring(entry.modelCount) .. " models · " .. entry.baseURL,
                            { color = "text-weak", truncate = true }),
                    }),
                }))
            end
            return ui.col({ w = "full", shrink = true, minH = 0 }, {
                ui.dialogHeader({ title = "Import providers", hideClose = true }),
                ui.divider(),
                ui.col({ w = "full", px = 16, pt = 16, pb = 8, gap = 12, scrollY = true, shrink = true, minH = 0 }, {
                    ui.text("Choose a source on this gateway, then review the providers to import.", { wrap = true, color = "text-weak" }),
                    ui.row({ w = "full", gap = 6, wrap = true }, sourceButtons),
                    ui.col({ w = "full", gap = 8 }, rows),
                    if status ~= "" then ui.text(status, { wrap = true, color = "text-weak" }) else nil,
                }),
                ui.row({ w = "full", pad = 16, gap = 8, justify = "end" }, {
                    ui.button({ key = "rsh2-import-cancel", text = "Cancel", variant = "ghost", disabled = phase ~= "idle",
                        onPress = view:Handler(function() Dialog:Close() end) }),
                    ui.button({ key = "rsh2-import-apply", text = "Import selected", variant = "neutral",
                        disabled = phase ~= "idle" or not importSource or not Server:CanWrite(),
                        onPress = view:Handler(applyImport) }),
                }),
            })
        end,
    })

    local function actions(view: View, providerId: string, removeConfig: boolean)
        local provider = current[providerId] or listed[providerId]
        if not provider then return nil end
        local disabled = phase ~= "idle" or not Server:CanWrite()
        local name = provider.name or providerId
        local function action(key: string, glyph: IconName, label: string, run: () -> ())
            return ui.iconButton({
                key = key .. providerId, icon = glyph, size = "large", variant = "ghost-muted",
                label = label, help = label, disabled = disabled, onPress = view:Handler(run),
            })
        end
        return ui.row({ gap = 4, align = "center" }, {
            action("rsh2-test-provider-", "outline-rotate-clockwise", "Test " .. name, function() probe(providerId) end),
            action("rsh2-edit-provider-", "pencil-line", "Edit " .. name, function() open(providerId, provider) end),
            action("rsh2-provider-models-", "plus", "Add models to " .. name, function() openModels(providerId) end),
            if removeConfig and current[providerId] then action("rsh2-remove-provider-", "trash", "Remove " .. name,
                function() remove(providerId, nil) end) else nil,
        })
    end

    local page = ctx:AddSettingsPage({
        id = "rsh2-providers",
        title = "Providers",
        entries = {{ id = "rsh2-title-model", title = "Title model", keywords = "model provider API key base URL" }},
        render = function(view: View, props: any)
            local server = active()
            if loadedServer ~= server and phase == "idle" then
                loadedServer = server
                task.spawn(function() refresh(server) end)
            end
            local part = props.part or "title"
            if part == "actions" then
                return actions(view, props.provider, props.shown[1] == "remove-config")
            end
            if part == "models" then
                local providerId = props.provider
                local configured = if current[providerId] then current[providerId].models or {} else {}
                local activeModels: { [string]: boolean } = {}
                local rows: { UiNode } = {}
                for _, model in catalogModels do
                    if model.providerID == providerId then activeModels[model.id] = true end
                end
                for modelId, model in configured do
                    if not activeModels[modelId] then
                        table.insert(rows, ui.settingsRow({ id = "rsh2-model-" .. providerId .. "-" .. modelId, title = model.name or modelId },
                            ui.iconButton({ key = "rsh2-remove-model-" .. modelId, icon = "trash", variant = "ghost-muted",
                                label = "Remove " .. (model.name or modelId), disabled = phase ~= "idle" or not Server:CanWrite(),
                                onPress = view:Handler(function() remove(providerId, modelId) end) })))
                    end
                end
                return if #rows > 0 then ui.col({ w = "full" }, rows) else nil
            end
            if part == "model-action" then
                local providerId, modelId = props.provider, props.shown[1]
                local provider = current[providerId]
                if not provider or not provider.models or not provider.models[modelId] then return nil end
                return ui.iconButton({ key = "rsh2-remove-model-" .. modelId, icon = "trash", variant = "ghost-muted",
                    label = "Remove " .. modelId, help = "Remove " .. modelId, disabled = phase ~= "idle" or not Server:CanWrite(),
                    onPress = view:Handler(function() remove(providerId, modelId) end) })
            end
            if part == "footer" then
                return ui.row({}, {
                    ui.button({ key = "rsh2-add-provider", text = "Add custom provider", variant = "ghost-muted",
                        disabled = phase ~= "idle" or not Server:CanWrite(),
                        onPress = view:Handler(function() open(nil, nil) end) }),
                    ui.button({ key = "rsh2-import-providers", text = "Import providers", variant = "ghost-muted",
                        disabled = phase ~= "idle" or not Server:CanWrite(),
                        onPress = view:Handler(function()
                            importSource, importEntries, importSelected, status = nil, {}, {}, ""
                            Dialog:Open("provider-import")
                        end) }),
                })
            end
            if part == "configured" then
                local shown: { [string]: boolean } = {}
                for _, providerId in props.shown do shown[providerId] = true end
                local ids: { string } = {}
                for providerId in current do if not shown[providerId] then table.insert(ids, providerId) end end
                table.sort(ids)
                local rows: { UiNode } = {}
                for _, providerId in ids do
                    local provider = current[providerId]
                    local controls = actions(view, providerId, true)
                    if controls then
                        table.insert(rows, ui.row({ w = "full", minH = 48, gap = 8, align = "center" }, {
                            ui.text(provider.name or providerId, { grow = 1, shrink = true, truncate = true, weight = "medium" }),
                            ui.badge({ text = "Config" }),
                            controls,
                        }))
                    end
                end
                return if #rows > 0 then ui.col({ w = "full", gap = 8 }, rows) else nil
            end
            local titleSetting = ui.settingsList({}, {
                ui.settingsRow({ id = "rsh2-title-model", title = "Title model",
                    description = "Choose the model that generates session titles." },
                    ui.row({ gap = 8, align = "center" }, {
                        if titleModel ~= "" then ui.button({ key = "rsh2-title-model-reset", text = "Reset", variant = "ghost-muted",
                            disabled = phase ~= "idle" or not Server:CanWrite(),
                            onPress = view:Handler(function() setTitleModel("", false) end) }) else nil,
                        ui.button({ key = "rsh2-title-model-select", text = if titleModel == "" then "Automatic" else titleModel,
                            variant = "ghost-muted", icon = "chevron-down", disabled = phase ~= "idle" or not Server:CanWrite(),
                            onPress = view:Handler(function() status = ""; titleSearch:SetText(""); Dialog:Open("title-model") end) }),
                    })),
            })
            return ui.col({ w = "full", gap = 8 }, {
                titleSetting,
                if status ~= "" then ui.text(status, { wrap = true }) else nil,
            })
        end,
    })
    signal:Connect(function() page:Refresh() end)
    ctx:AddCommand({ id = "rsh2.providers", title = "rsh2: Open Providers", run = function() Layout:OpenSettings("rsh2-providers") end })
end

return { mount = mount }
