--!strict
local ui = require("@opencode/ui")

local contextTitles: { [string]: string } = {
    system = "System and harness",
    policy = "Policy",
    instructions = "Session instructions",
    memory = "Recalled memory",
    checkpoint = "Compaction checkpoint",
    messages = "Conversation",
    ["tool history"] = "Tool calls and results",
    ["tool definitions"] = "Tool definitions",
}

local function contextRows(context: any): { UiNode }
    if not context then
        return { ui.text("Context breakdown unavailable for this call.", { wrap = true, color = "text-weak" }) }
    end
    local categories = table.clone(context.categories)
    table.sort(categories, function(a, b) return a.tokens > b.tokens end)
    local rows: { UiNode } = {
        ui.text("Context breakdown · estimated tokens", { weight = "semibold", wrap = true }),
    }
    for _, part in categories do
        local title = contextTitles[part.kind] or part.label
        table.insert(rows, ui.text(`{title} · {part.tokens}`, { wrap = true }))
    end
    if context.media > 0 then
        table.insert(rows, ui.text(`Media items outside the text estimate: {context.media}`, { wrap = true, color = "text-weak" }))
    end
    return rows
end

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Sessions = ctx:GetService("Sessions")
    local Layout = ctx:GetService("Layout")
    local changed = ctx:CreateSignal()
    local target: string? = nil
    local selectedServer: string? = nil
    local rows: { any }? = nil
    local errorText: string? = nil
    local expanded: { [string]: boolean } = {}
    local revision = 0

    local function load(server: string, id: string)
        revision += 1
        local request = revision
        selectedServer, target, rows, errorText = server, id, nil, nil
        changed:Fire()
        local path = `/api/experimental/session/{Server:EncodeUri(id)}/trajectory`
        local result = Server:RequestAsync("GET", path, nil, { server = server })
        if request ~= revision then return end
        if result.ok and type(result.json) == "table" then
            rows = result.json.data or {}
        else
            errorText = result.error or `HTTP {result.status}`
        end
        changed:Fire()
    end

    local panel = ctx:AddPanel({
        id = "trajectory",
        title = "Trajectory",
        icon = "status",
        description = "Model calls for this session",
        render = function(view, props)
            local server = Servers:Current() or "local"
            if target ~= props.sessionId or selectedServer ~= server then
                target, selectedServer, rows, errorText = props.sessionId, server, nil, nil
                expanded = {}
                task.spawn(function() load(server, props.sessionId) end)
            end
            local entries = rows
            local controls = ui.row({ w = "full", gap = 8, justify = "between", align = "center" }, {
                ui.text(if entries then `{#entries} model calls` else "Trajectory", { weight = "semibold" }),
                ui.button({ key = "rsh-trajectory-refresh", text = "Refresh", onPress = view:Handler(function() load(server, props.sessionId) end) }),
            })
            if not entries or #entries == 0 then
                return ui.col({ w = "full", pad = 12, gap = 12 }, {
                    controls,
                    ui.text(errorText or (if entries then "No model calls recorded for this session." else "Loading trajectory…"), { wrap = true }),
                })
            end
            local items: { UiNode } = {}
            for _, item in entries do
                local usage = item.tokens
                local timestamp = os.date("!%Y-%m-%d %H:%M:%S", math.floor(item.time / 1000))
                local kind = item.kind or "step"
                local detail = `{timestamp} UTC · {kind} · {item.status} · {item.durationMs} ms`
                table.insert(items, ui.col({ key = item.id, w = "full", gap = 6 }, {
                    ui.settingsRow({ id = item.id, title = `{item.providerID}/{item.modelID}`, description = detail },
                        ui.button({ key = `rsh-trajectory-details-{item.id}`, text = if expanded[item.id] then "Hide" else "Details",
                            onPress = view:Handler(function() expanded[item.id] = not expanded[item.id]; changed:Fire() end) })),
                    if expanded[item.id] then ui.col({ w = "full", gap = 4, px = 12, pb = 8 }, {
                        ui.text(`Provider usage · Input {usage.input} · Output {usage.output} · Cache read {usage.cache.read} · Cache write {usage.cache.write} · Reasoning {usage.reasoning}`, { wrap = true }),
                        ui.col({ w = "full", gap = 2 }, contextRows(item.context)),
                        ui.text("Messages: " .. table.concat(item.messages, ", "), { wrap = true, color = "text-weak" }),
                        ui.text("Tools: " .. table.concat(item.tools, ", "), { wrap = true, color = "text-weak" }),
                    }) else nil,
                }))
            end
            return ui.col({ w = "full", h = "full", pad = 12, gap = 8 }, {
                controls,
                ui.col({ key = "rsh-trajectory-scroll", w = "full", grow = 1, minH = 0, shrink = true, scrollY = true },
                    { ui.settingsList({ title = "Calls" }, items) }),
            })
        end,
    })
    changed:Connect(function() panel:Refresh() end)
    ctx:AddCommand({ id = "rsh.trajectory", title = "RSH: Trajectory", requiresSession = true,
        run = function()
            if Sessions:Routed() then Layout:OpenPanel("trajectory") end
        end })
end

return { mount = mount }
