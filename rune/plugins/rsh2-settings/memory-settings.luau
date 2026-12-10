--!strict
local ui = require("@opencode/ui")
local endpoint = "/api/experimental/rsh/memory"

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Sessions = ctx:GetService("Sessions")
    local Composer = ctx:GetService("Composer")
    local Layout = ctx:GetService("Layout")
    local changed = ctx:CreateSignal()
    local every = ctx:CreateEditor("")
    local depth = ctx:CreateEditor("")
    local timeout = ctx:CreateEditor("")
    local inputChars = ctx:CreateEditor("")
    local count = ctx:CreateEditor("")
    local contextChars = ctx:CreateEditor("")
    local embeddingID = ctx:CreateEditor("")
    local extractionID = ctx:CreateEditor("")
    local settings: any = nil
    local status: any = nil
    local policy: any = nil
    local lastRecall: { any } = {}
    local providers: { ui.UiSelectOption } = {}
    local models: { any } = {}
    local serverKey: string? = nil
    local sessionKey: string? = nil
    local errorText: string? = nil
    local busy = false

    local function request(server: string, method: HttpMethod, route: string, body: any?): ServerResponse
        return Server:RequestAsync(method, route, body, { server = server, directory = Composer:Directory() })
    end

    local function readAll(server: string, session: string?)
        local result = request(server, "GET", endpoint .. "/settings", nil)
        if serverKey ~= server then return end
        if not result.ok then errorText = result.error or "Could not load memory settings"; return end
        local data = result.json
        settings = data
        every:SetText(tostring(data.extractionEveryTurns))
        depth:SetText(tostring(data.graphDepth))
        timeout:SetText(tostring(data.extractionTimeoutSeconds))
        inputChars:SetText(tostring(data.extractionInputChars))
        count:SetText(tostring(data.recallLimit))
        contextChars:SetText(tostring(data.recallTokens))
        embeddingID:SetText(if data.embedding.model then data.embedding.model.modelID else "")
        extractionID:SetText(if data.extraction.model then data.extraction.model.modelID else "")
        local providerResult = request(server, "GET", "/api/provider", nil)
        local modelResult = request(server, "GET", "/api/model", nil)
        if serverKey ~= server then return end
        providers = {}
        local rows = if providerResult.ok then providerResult.json else {}
        for _, provider in rows.data or rows do
            if type(provider.id) == "string" then
                table.insert(providers, { value = provider.id, label = provider.name or provider.id })
            end
        end
        table.sort(providers, function(a, b) return a.label < b.label end)
        models = if modelResult.ok then (modelResult.json.data or modelResult.json) else {}
        local current = request(server, "GET", endpoint .. "/status", nil)
        if current.ok then status = current.json end
        if session then
            local access = request(server, "GET", endpoint .. "/policy/" .. Server:EncodeUri(session), nil)
            if sessionKey == session and access.ok then policy = access.json end
            local recalled = request(server, "GET", endpoint .. "/recalled/" .. Server:EncodeUri(session), nil)
            if sessionKey == session and recalled.ok then lastRecall = recalled.json end
        end
    end

    local page = ctx:AddSettingsPage({
        id = "rsh-memory-settings",
        title = "Memories",
        description = "Choose how graph memories are extracted, indexed and used in chat.",
        render = function(view: View)
            local server = Servers:Current() or "local"
            local routed = Sessions:Routed()
            local session = if routed and routed.serverId == server then routed.id else nil
            local function run(action: () -> ())
                if busy then return end
                busy, errorText = true, nil
                changed:Fire()
                action()
                busy = false
                changed:Fire()
            end
            if (serverKey ~= server or sessionKey ~= session) and not busy then
                serverKey, sessionKey, settings, status, policy = server, session, nil, nil, nil
                lastRecall = {}
                task.spawn(function() run(function() readAll(server, session) end) end)
            end
            if not settings then
                return ui.col({ gap = 8 }, {
                    ui.text(errorText or "Loading memory settings…", { wrap = true }),
                    if errorText then ui.button({ text = "Retry", onPress = view:Handler(function()
                        run(function() readAll(server, session) end)
                    end) }) else nil,
                })
            end
            local data = settings
            local disabled = busy or not Server:CanWrite()
            local function select(key: string, label: string, current: string, options: { ui.UiSelectOption }, callback: (string) -> ()): UiNode
                return ui.select({ key = key, label = label, value = current, options = options, disabled = disabled,
                    onChange = view:Handler(function(event: any)
                        if type(event.value) == "string" and event.value ~= current then callback(event.value); changed:Fire() end
                    end) })
            end
            local function modelRows(key: string, source: any, editor: any): { UiNode }
                local model = source.model
                if source.mode ~= "external" or not model then return {} end
                local options: { ui.UiSelectOption } = {}
                for _, item in models do
                    if item.providerID == model.providerID and type(item.id) == "string" then
                        table.insert(options, { value = item.id, label = item.name or item.id })
                    end
                end
                return {
                    ui.settingsRow({ id = key .. "-provider", title = "Provider" },
                        select(key .. "-provider-pick", "Provider", model.providerID, providers, function(id)
                            model.providerID, model.modelID = id, ""; editor:SetText("")
                        end)),
                    if #options > 0 then ui.settingsRow({ id = key .. "-model", title = "Catalog model" },
                        select(key .. "-model-pick", "Model", model.modelID, options, function(id)
                            model.modelID = id; editor:SetText(id)
                        end)) else nil,
                    ui.settingsRow({ id = key .. "-model-id", title = "Model ID" },
                        ui.field({ key = key .. "-model-input", editor = editor, w = 220, label = "Model ID", disabled = disabled })),
                }
            end
            local embeddingRows: { UiNode } = {
                ui.settingsRow({ id = "memory-embedder", title = "Embedding source", description = "An external provider receives memory text and search queries." },
                    select("memory-embedding-mode", "Embedding source", data.embedding.mode, {
                        { value = "onnx", label = "Built-in ONNX" }, { value = "external", label = "External provider" },
                    }, function(value)
                        data.embedding = if value == "external" then { mode = value, model = { providerID = "", modelID = "" } } else { mode = value }
                        embeddingID:SetText("")
                    end)),
            }
            for _, row in modelRows("memory-embedding", data.embedding, embeddingID) do table.insert(embeddingRows, row) end
            local extractionRows: { UiNode } = {
                ui.settingsRow({ id = "memory-extractor", title = "Extraction source", description = "The selected model receives excerpts of the user message and final answer." },
                    select("memory-extraction-mode", "Extraction source", data.extraction.mode, {
                        { value = "off", label = "Off" }, { value = "session", label = "Session model" },
                        { value = "external", label = "External provider" },
                    }, function(value)
                        data.extraction = if value == "external" then { mode = value, model = { providerID = "", modelID = "" } } else { mode = value }
                        extractionID:SetText("")
                    end)),
            }
            for _, row in modelRows("memory-extraction", data.extraction, extractionID) do table.insert(extractionRows, row) end
            local function numberRow(key: string, title: string, editor: any): UiNode
                return ui.settingsRow({ id = key, title = title },
                    ui.field({ key = key .. "-value", label = title, editor = editor, w = 95, disabled = disabled }))
            end
            table.insert(extractionRows, numberRow("memory-every", "Run every N completed turns", every))
            table.insert(extractionRows, numberRow("memory-timeout", "Timeout (seconds)", timeout))
            table.insert(extractionRows, numberRow("memory-input", "Transcript limit (characters)", inputChars))
            local function toggle(key: string, label: string, checked: boolean, update: (boolean) -> ()): UiNode
                return ui.settingsRow({ id = key, title = label }, ui.switch({
                    key = key .. "-switch", label = label, checked = checked, disabled = disabled,
                    onChange = view:Handler(function(event: any) update(event.checked == true); changed:Fire() end),
                }))
            end
            local function maintain(action: string)
                run(function()
                    local result = request(server, "POST", endpoint .. "/maintenance", { action = action })
                    if result.ok then status = result.json else errorText = result.error or "Memory operation failed" end
                end)
            end
            local function savePolicy(field: string, checked: boolean)
                if not session or not policy then return end
                local nextPolicy = table.clone(policy)
                nextPolicy[field] = checked
                run(function()
                    local res = request(server, "PUT", endpoint .. "/policy/" .. Server:EncodeUri(session), nextPolicy)
                    if res.ok then policy = res.json else errorText = res.error or "Could not save session memory settings" end
                end)
            end
            local recallRows: { UiNode } = {}
            for _, item in lastRecall do
                table.insert(recallRows, ui.text(item.text, { key = "memory-recalled-" .. item.id, wrap = true }))
            end
            return ui.col({ w = "full", gap = 14 }, {
                ui.settingsList({ title = "Embeddings" }, embeddingRows),
                ui.settingsList({ title = "Extraction" }, extractionRows),
                ui.settingsList({ title = "Chat context" }, {
                    toggle("memory-recall", "Recall memories automatically", data.recall, function(on) data.recall = on end),
                    numberRow("memory-limit", "Maximum memories", count),
                    numberRow("memory-graph-depth", "Search link depth", depth),
                    numberRow("memory-context", "Context budget (estimated tokens)", contextChars),
                }),
                if session and policy then ui.settingsList({ title = "Current session" }, {
                    toggle("memory-session-read", "Read memories", policy.read, function(on) savePolicy("read", on) end),
                    toggle("memory-session-write", "Extract memories from this session", policy.write, function(on) savePolicy("write", on) end),
                }) else nil,
                if #recallRows > 0 then ui.settingsList({ title = "Memories used in the latest turn" }, recallRows) else nil,
                ui.row({ gap = 8, wrap = true }, {
                    ui.button({ text = "Save settings", variant = "primary", disabled = disabled, onPress = view:Handler(function()
                        run(function()
                            data.extractionEveryTurns, data.graphDepth = tonumber(every:Text()), tonumber(depth:Text())
                            data.extractionTimeoutSeconds, data.extractionInputChars = tonumber(timeout:Text()), tonumber(inputChars:Text())
                            data.recallLimit, data.recallTokens = tonumber(count:Text()), tonumber(contextChars:Text())
                            if data.embedding.model then data.embedding.model.modelID = embeddingID:Text() end
                            if data.extraction.model then data.extraction.model.modelID = extractionID:Text() end
                            local result = request(server, "PUT", endpoint .. "/settings", data)
                            if result.ok then settings = result.json else errorText = result.error or "Could not save memory settings" end
                        end)
                    end) }),
                    ui.button({ text = "Test embedding", disabled = disabled, onPress = view:Handler(function() maintain("test") end) }),
                    ui.button({ text = "Reindex", disabled = disabled, onPress = view:Handler(function() maintain("reindex") end) }),
                    ui.button({ text = "Retry extraction", disabled = disabled, onPress = view:Handler(function() maintain("retry") end) }),
                    ui.button({ text = "Refresh status", disabled = busy, onPress = view:Handler(function()
                        run(function()
                            local result = request(server, "GET", endpoint .. "/status", nil)
                            if result.ok then status = result.json else errorText = result.error end
                        end)
                    end) }),
                }),
                if status then ui.text(`Indexed {status.indexed} of {status.nodes} · Extraction: {status.queued} queued, {status.failed} failed`, { wrap = true }) else nil,
                if status and status.indexError then ui.text(status.indexError, { wrap = true }) else nil,
                if status and status.lastError then ui.text(status.lastError, { wrap = true }) else nil,
                if errorText then ui.text(errorText, { wrap = true }) else nil,
            })
        end,
    })
    changed:Connect(function() page:Refresh() end)
    ctx:AddCommand({ id = "rsh.memory.settings", title = "RSH: Memory Settings", run = function() Layout:OpenSettings("rsh-memory-settings") end })
end

return { mount = mount }
