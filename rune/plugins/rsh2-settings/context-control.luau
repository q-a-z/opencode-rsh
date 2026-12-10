--!strict
local ui = require("@opencode/ui")

type Item = { id: string?, kind: string, label: string, tokens: number }
type Report = { model: string?, capacity: number?, usage: { input: number, cache: { read: number, write: number } }?,
    estimate: { categories: { Item }, largest: { Item }, media: number }? }

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Composer = ctx:GetService("Composer")
    local Timeline = ctx:GetService("Timeline")
    local Workspace = ctx:GetService("Workspace")
    local Layout = ctx:GetService("Layout")
    local changed = ctx:CreateSignal()
    local session: string? = nil
    local server: string? = nil
    local report: Report? = nil
    local status: string? = nil
    local revision = 0

    local function load(id: string, onServer: string, directory: string)
        revision += 1
        local pending = revision
        status = "Loading context…"
        changed:Fire()
        local result = Server:RequestAsync("GET", `/api/experimental/session/{Server:EncodeUri(id)}/context-report`,
            nil, { server = onServer, directory = directory })
        if pending ~= revision then return end
        if result.ok and type(result.json) == "table" then
            report, status = result.json :: Report, nil
        else
            status = result.error or `HTTP {result.status}`
        end
        changed:Fire()
    end

    local panel = ctx:AddPanel({
        id = "context-control",
        title = "Context controls",
        icon = "status",
        description = "Review prompt usage and manage the next turn",
        render = function(view, props)
            local target = Servers:Current() or "local"
            if session ~= props.sessionId or server ~= target then
                session, server, report, status = props.sessionId, target, nil, nil
                task.spawn(load, props.sessionId, target, props.directory)
            end
            local value = report
            local actual = value and value.usage
            local estimated = value and value.estimate
            local draftFiles = if Composer.DraftFiles then Composer:DraftFiles() else {}
            local controls = ui.row({ gap = 6, wrap = true }, {
                ui.button({ key = "refresh-context-report", text = "Refresh", onPress = view:Handler(function()
                    load(props.sessionId, target, props.directory)
                end) }),
                ui.button({ key = "compact-context-report", text = "Compact context", disabled = not Server:CanWrite(),
                    onPress = view:Handler(function()
                        local pending = revision
                        local result = Server:RequestAsync("POST", `/api/session/{Server:EncodeUri(props.sessionId)}/compact`, {},
                            { server = target, directory = props.directory })
                        if pending ~= revision then return end
                        status = if result.ok then "Compaction queued." else result.error or `HTTP {result.status}`
                        changed:Fire()
                    end) }),
            })
            local items: { UiNode } = { controls }
            if status then table.insert(items, ui.text(status, { wrap = true })) end
            if actual then
                local tokens = actual.input + actual.cache.read + actual.cache.write
                local capacity = if value and value.capacity and value.capacity > 0 then ` / {value.capacity}` else ""
                table.insert(items, ui.text(`{tokens}{capacity} input tokens · {value and value.model or ""}`, { wrap = true, weight = "semibold" }))
            elseif value then
                table.insert(items, ui.text("No completed model request in this session.", { wrap = true }))
            end
            if estimated then
                table.insert(items, ui.text("Text estimates · roughly four characters per token. Media and provider overhead are excluded.",
                    { wrap = true, color = "text-weak" }))
                if estimated.media > 0 then table.insert(items, ui.text(`Media items: {estimated.media}`)) end
                for _, item in estimated.categories do
                    table.insert(items, ui.settingsRow({ id = "context-kind-" .. item.kind, title = item.label },
                        ui.text(`~{item.tokens} tokens`)))
                end
                if #estimated.largest > 0 then table.insert(items, ui.text("Largest items", { weight = "semibold" })) end
                for index, item in estimated.largest do
                    local id = item.id
                    table.insert(items, ui.settingsRow({ id = `context-largest-{index}`, title = item.label, description = item.kind },
                        ui.row({ gap = 5, align = "center" }, {
                            ui.text(`~{item.tokens}`),
                            if id then ui.button({ key = `open-context-item-{index}`, text = "Show",
                                onPress = view:Handler(function() Timeline:ScrollToMessage(props.sessionId, id) end) }) else nil,
                        })))
                end
            end
            if #draftFiles > 0 then
                table.insert(items, ui.text("Files on the next prompt", { weight = "semibold" }))
                for index, file in draftFiles do
                    table.insert(items, ui.settingsRow({ id = `context-draft-file-{index}`, title = file.name },
                        ui.row({ gap = 5 }, {
                            if file.kind == "path" then ui.button({ key = `context-draft-open-{index}`, text = "Open",
                                onPress = view:Handler(function() Workspace:OpenFile(props.sessionId, file.id, { preview = true }) end) }) else nil,
                            ui.button({ key = `context-draft-remove-{index}`, text = "Remove",
                                onPress = view:Handler(function() Composer:RemoveDraftFile(props.sessionId, file.kind, file.id) end) }),
                        })))
                end
            end
            return ui.col({ key = "context-controls-scroll", w = "full", h = "full", minH = 0, scrollY = true, pad = 12, gap = 8 }, items)
        end,
    })
    changed:Connect(function() panel:Refresh() end)
    ctx:AddCommand({ id = "rsh.context-control", title = "RSH: Context controls", requiresSession = true,
        run = function() Layout:OpenPanel("context-control") end })
end

return { mount = mount }
