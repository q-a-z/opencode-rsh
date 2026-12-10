--!strict
local ui = require("@opencode/ui")
local daySeconds = 86400

local function tokens(t: any): number
    if type(t) ~= "table" then return 0 end
    return (t.input or 0) + (t.output or 0) + (t.reasoning or 0)
        + (if t.cache then (t.cache.read or 0) + (t.cache.write or 0) else 0)
end

local function display(n: number): string
    if n >= 1e9 then return string.format("%.1fB", n / 1e9) end
    if n >= 1e6 then return string.format("%.1fM", n / 1e6) end
    if n >= 1e3 then return string.format("%.1fK", n / 1e3) end
    return tostring(n)
end

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Layout = ctx:GetService("Layout")
    local Commands = ctx:GetService("Commands")
    local changed = ctx:CreateSignal()
    local state: { server: string, result: any?, error: string? }? = nil
    local days = 7

    local function load(server: string)
        local pending = { server = server, result = nil, error = nil }
        state = pending
        changed:Fire()
        local result = Server:RequestAsync("GET", "/api/experimental/session/stats?tools=none", nil, { server = server })
        if state ~= pending then return end
        if result.ok and type(result.json) == "table" then
            state = { server = server, result = result.json.data }
        else
            state = { server = server, error = result.error or `HTTP {result.status}` }
        end
        changed:Fire()
    end

    local page = ctx:AddSettingsPage({
        id = "rsh-usage",
        title = "Usage",
        description = "Token history and provider breakdown for the connected gateway.",
        render = function(view)
            local server = Servers:Current() or "local"
            if state == nil or state.server ~= server then
                state = { server = server }
                task.spawn(function() load(server) end)
            end
            local current = state
            local actions = ui.row({ gap = 8 }, {
                ui.button({ key = "rsh-usage-refresh", text = "Refresh", onPress = view:Handler(function() load(server) end) }),
                ui.button({ key = "rsh-usage-quotas", text = "Provider limits", onPress = view:Handler(function() Commands:Run("usage.view") end) }),
            })
            if not current or not current.result then
                return ui.col({ gap = 12 }, { actions, ui.text(if current and current.error then current.error else "Loading usage…") })
            end
            local data = current.result
            local today = math.floor(os.time() / daySeconds) * daySeconds
            local function date(when: number): string
                return os.date("!%Y-%m-%d", when) :: string
            end
            local daily: { [string]: number } = {}
            local peak, active = 0, 0
            local hasDailyTokens = false
            for _, item in data.activity or {} do
                local n = item.tokens or 0
                hasDailyTokens = hasDailyTokens or item.tokens ~= nil
                daily[item.date] = n
                peak = math.max(peak, n)
                if n > 0 then active += 1 end
            end
            local columns: { UiNode } = {}
            for week = 0, 12 do
                local cells: { UiNode } = {}
                for weekday = 0, 6 do
                    local id = date(today - (90 - (week * 7 + weekday)) * daySeconds)
                    local n = daily[id] or 0
                    table.insert(cells, ui.box({ key = id, w = 12, h = 12, radius = 3,
                        fill = if n > 0 then "accent" else "surface-hover",
                        opacity = if n > 0 then 0.22 + 0.78 * (n / math.max(1, peak)) else 1,
                        help = `{id} · {display(n)} tokens`,
                    }))
                end
                table.insert(columns, ui.col({ gap = 3 }, cells))
            end
            local trend: { UiNode } = {}
            for index = days - 1, 0, -1 do
                local id = date(today - index * daySeconds)
                local n = daily[id] or 0
                table.insert(trend, ui.box({ key = id, w = 6, grow = 1, h = math.max(2, 60 * n / math.max(1, peak)),
                    radius = 2, fill = if n > 0 then "accent" else "surface-hover", help = `{id} · {display(n)} tokens` }))
            end
            local groups: { [string]: { tokens: number, steps: number } } = {}
            for _, item in data.models or {} do
                local provider = item.model.providerID
                local group = groups[provider] or { tokens = 0, steps = 0 }
                group.tokens += tokens(item.tokens)
                group.steps += item.steps
                groups[provider] = group
            end
            local providers = {}
            for id, group in groups do table.insert(providers, { id = id, tokens = group.tokens, steps = group.steps }) end
            table.sort(providers, function(a,b) return a.tokens > b.tokens or (a.tokens == b.tokens and a.id < b.id) end)
            local rows: { UiNode } = {}
            for _, provider in providers do
                table.insert(rows, ui.settingsRow({ id = `usage-provider-{provider.id}`, title = provider.id,
                    description = `{display(provider.steps)} model steps` }, ui.text(`{display(provider.tokens)} tokens`)))
            end
            if #rows == 0 then table.insert(rows, ui.text("No provider usage recorded.")) end
            local totals = ui.settingsList({ title = "Overview" }, {
                ui.settingsRow({ id = "rsh-usage-total", title = "Total tokens" }, ui.text(display(tokens(data.tokens)))),
                ui.settingsRow({ id = "rsh-usage-today", title = "Today (UTC)" }, ui.text(if hasDailyTokens then display(daily[date(today)] or 0) else "—")),
                ui.settingsRow({ id = "rsh-usage-peak", title = "Peak day" }, ui.text(if hasDailyTokens then display(peak) else "—")),
                ui.settingsRow({ id = "rsh-usage-days", title = "Active days" }, ui.text(tostring(if hasDailyTokens then active else data.activeDays or 0))),
            })
            local activity = if hasDailyTokens or #(data.activity or {}) == 0 then ui.col({ w = "full", gap = 8 }, {
                ui.text("Token activity · 13 weeks", { weight = "semibold" }),
                ui.row({ gap = 3, wrap = true }, columns),
                ui.row({ gap = 8 }, {
                    ui.button({ text = "7 days", variant = if days == 7 then "neutral" else "ghost", onPress = view:Handler(function() days = 7; changed:Fire() end) }),
                    ui.button({ text = "30 days", variant = if days == 30 then "neutral" else "ghost", onPress = view:Handler(function() days = 30; changed:Fire() end) }),
                }),
                ui.row({ w = "full", h = 60, gap = 3, align = "end" }, trend),
            }) else ui.text("Daily token history requires the updated rsh2 gateway.")
            return ui.col({ w = "full", gap = 16 }, { actions, totals, activity, ui.settingsList({ title = "Providers" }, rows) })
        end,
    })
    changed:Connect(function() page:Refresh() end)
    ctx:AddCommand({ id = "rsh.usage", title = "RSH: Usage", run = function() Layout:OpenSettings("rsh-usage") end })
end

return { mount = mount }
