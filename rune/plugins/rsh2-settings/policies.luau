--!strict
local ui = require("@opencode/ui")

type Rule = { action: string, resource: string, effect: string }
type Agent = { id: string, name: string, permissions: { Rule } }
type Draft = { server: string, id: string?, name: string, effective: { Rule }, rules: { Rule }, original: { Rule }, dirty: boolean, editing: number? }

local endpoint = "/api/experimental/config/editor/global"
local sectionEndpoint = endpoint .. "/section"

local function copyRules(value: any): { Rule }
    local result: { Rule } = {}
    if type(value) ~= "table" then return result end
    for _, rule in value do
        if type(rule) == "table" and type(rule.action) == "string" and type(rule.resource) == "string"
            and (rule.effect == "allow" or rule.effect == "ask" or rule.effect == "deny") then
            table.insert(result, { action = rule.action, resource = rule.resource, effect = rule.effect })
        end
    end
    return result
end

local function sameRules(a: { Rule }, b: { Rule }): boolean
    if #a ~= #b then return false end
    for i, rule in a do
        local other = b[i]
        if not other or rule.action ~= other.action or rule.resource ~= other.resource or rule.effect ~= other.effect then return false end
    end
    return true
end

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Dialog = ctx:GetService("Dialog")
    local changed = ctx:CreateSignal()
    local action = ctx:CreateEditor("")
    local resource = ctx:CreateEditor("")
    local effect = "ask"
    local loadedServer: string? = nil
    local configured: any = nil
    local agents: { Agent }? = nil
    local problem: string? = nil
    local formError: string? = nil
    local draft: Draft? = nil
    local saving = false

    local function active(): string
        return Servers:Current() or "local"
    end

    local function sectionOf(json: any): any
        local values = if type(json) == "table" then json.values else nil
        return if type(values) == "table" and type(values.policies) == "table" then values.policies else {}
    end

    local function refresh(server: string)
        local config = Server:RequestAsync("GET", endpoint, nil, { server = server })
        if loadedServer ~= server then return end
        if not config.ok or type(config.json) ~= "table" or config.json.error then
            problem = if config.ok then config.json.error or "Could not read settings" else config.error or `HTTP {config.status}`
            agents = nil
            changed:Fire()
            return
        end
        local registry = Server:RequestAsync("GET", "/api/agent", nil, { server = server })
        if loadedServer ~= server then return end
        if not registry.ok or type(registry.json) ~= "table" then
            problem, agents = registry.error or `HTTP {registry.status}`, nil
            changed:Fire()
            return
        end
        configured = sectionOf(config.json)
        local listed: { Agent } = {}
        local source = registry.json.data or registry.json
        for _, item in source do
            if type(item.id) == "string" then
                table.insert(listed, { id = item.id, name = item.name or item.id,
                    permissions = copyRules(item.permissions) })
            end
        end
        table.sort(listed, function(a, b) return a.name < b.name end)
        agents, problem = listed, nil
        changed:Fire()
    end

    local function start(server: string, id: string?, name: string, rules: { Rule }, effective: { Rule })
        draft = { server = server, id = id, name = name, effective = copyRules(effective),
            rules = copyRules(rules), original = copyRules(rules), dirty = false }
        action:SetText("")
        resource:SetText("")
        effect, formError = "ask", nil
        Dialog:Open("rsh2-policy-rules")
    end

    local function stop()
        draft, formError = nil, nil
        Dialog:Close()
    end

    local function editRule(index: number)
        local current = draft
        if not current then return end
        local rule = current.rules[index]
        if not rule then return end
        current.editing = index
        action:SetText(rule.action)
        resource:SetText(rule.resource)
        effect, formError = rule.effect, nil
        changed:Fire()
    end

    local function applyRule()
        local current = draft
        if not current or saving then return end
        local act = string.match(action:Text(), "^%s*(.-)%s*$") or ""
        local res = string.match(resource:Text(), "^%s*(.-)%s*$") or ""
        if act == "" or res == "" then
            formError = "Enter both an action and a resource pattern. Use * for any value."
            changed:Fire()
            return
        end
        local rule = { action = act, resource = res, effect = effect }
        if current.editing then current.rules[current.editing] = rule else table.insert(current.rules, rule) end
        current.editing = nil
        current.dirty = not sameRules(current.rules, current.original)
        action:SetText("")
        resource:SetText("")
        effect, formError = "ask", nil
        changed:Fire()
    end

    local function save()
        local current = draft
        if not current or not current.dirty or saving or not Server:CanWrite() then return end
        if current.server ~= active() then
            formError = "The active server changed. Reopen these rules before saving."
            changed:Fire()
            return
        end
        saving, formError = true, nil
        changed:Fire()
        local response = Server:RequestAsync("GET", endpoint, nil, { server = current.server })
        if not response.ok or type(response.json) ~= "table" or response.json.error then
            formError = response.error or (if type(response.json) == "table" then response.json.error else nil) or `HTTP {response.status}`
        else
            local values: any = table.clone(sectionOf(response.json))
            local latest: { Rule } = if current.id then
                copyRules(if type(values.agents) == "table" and type(values.agents[current.id]) == "table"
                    then values.agents[current.id].permissions else nil)
                else copyRules(values.permissions)
            if not sameRules(latest, current.original) then
                formError = "These rules changed on the server. Discard and reopen to review the latest version."
            else
                local rules = if #current.rules > 0 then current.rules else nil
                if current.id then
                    local records: any = if type(values.agents) == "table" then table.clone(values.agents) else {}
                    local prior = records[current.id]
                    local entry: any = if type(prior) == "table" then table.clone(prior) else {}
                    entry.permissions = rules
                    records[current.id] = if next(entry) then entry else nil
                    values.agents = if next(records) then records else nil
                else
                    values.permissions = rules
                end
                local result = Server:RequestAsync("PUT", sectionEndpoint,
                    { section = "policies", values = values }, { server = current.server })
                if not result.ok or (type(result.json) == "table" and result.json.error) then
                    formError = result.error or (if type(result.json) == "table" then result.json.error else nil) or `HTTP {result.status}`
                end
            end
        end
        saving = false
        if draft == current and not formError then stop() end
        changed:Fire()
        if not formError and loadedServer == current.server then refresh(current.server) end
    end

    ctx:AddDialog({
        id = "rsh2-policy-rules", title = "Edit permission rules", size = "large",
        render = function(view)
            local current = draft
            if not current then return nil end
            local effectiveRows: { UiNode } = {}
            for index, rule in current.effective do
                table.insert(effectiveRows, ui.row({ key = `rsh2-policy-effective-{index}`, w = "full", minH = 28,
                    px = 12, py = 4, gap = 12, align = "center", wrap = true }, {
                    ui.text(rule.effect, { color = "text-weak" }),
                    ui.text(rule.action),
                    ui.text(rule.resource, { color = "text-weak" }),
                }))
            end
            local rows: { UiNode } = {}
            for index, rule in current.rules do
                table.insert(rows, ui.settingsRow({ id = `rsh2-policy-rule-{index}`, title = `{rule.effect} · {rule.action}`,
                    description = rule.resource }, ui.row({ gap = 6 }, {
                    ui.button({ key = `rsh2-policy-edit-{index}`, text = "Edit", disabled = saving,
                        onPress = view:Handler(function() editRule(index) end) }),
                    ui.button({ key = `rsh2-policy-remove-{index}`, text = "Remove", disabled = saving,
                        onPress = view:Handler(function()
                            table.remove(current.rules, index)
                            current.editing = nil
                            current.dirty = not sameRules(current.rules, current.original)
                            changed:Fire()
                        end) }),
                })))
            end
            return ui.col({ w = "full", h = "full" }, {
                ui.dialogHeader({ title = current.name, description = "Rules are evaluated in order; the last matching rule wins.", hideClose = true }),
                ui.col({ w = "full", px = 16, gap = 10, grow = 1, shrink = true, minH = 0, scrollY = true }, {
                    ui.settingsList({ title = if current.id then "Current effective rules" else "Configured global rules" },
                        if #effectiveRows > 0 then effectiveRows
                        else { ui.text(if current.id then "No effective rules reported by the server."
                            else "No global rules configured. Agent defaults may still apply.", { color = "text-weak" }) }),
                    ui.settingsList({ title = "Configured overrides" }, if #rows > 0 then rows
                        else { ui.text("No overrides in this scope.", { color = "text-weak" }) }),
                    ui.row({ w = "full", gap = 8, wrap = true }, {
                        ui.field({ key = "rsh2-policy-action", label = "Action", editor = action, w = 125,
                            placeholder = "read, edit, *", disabled = saving }),
                        ui.field({ key = "rsh2-policy-resource", label = "Resource pattern", editor = resource, grow = 1,
                            placeholder = "*, *.env", disabled = saving }),
                        ui.select({ key = "rsh2-policy-effect", label = "Decision", value = effect,
                            options = { { value = "ask", label = "Ask" }, { value = "allow", label = "Allow" }, { value = "deny", label = "Deny" } },
                            disabled = saving, onChange = view:Handler(function(event: any) effect = event.value; changed:Fire() end) }),
                    }),
                    ui.button({ key = "rsh2-policy-apply-rule", text = if current.editing then "Update rule" else "Add rule",
                        disabled = saving, onPress = view:Handler(applyRule) }),
                    if formError then ui.text(formError, { wrap = true }) else nil,
                }),
                if current.dirty then ui.row({ w = "full", pad = 16, gap = 8, justify = "end" }, {
                    ui.text("Unsaved changes", { color = "text-weak" }),
                    ui.button({ key = "rsh2-policy-discard", text = "Discard", disabled = saving, onPress = view:Handler(stop) }),
                    ui.button({ key = "rsh2-policy-save", text = "Save rules", variant = "primary",
                        disabled = saving or not Server:CanWrite(), onPress = view:Handler(save) }),
                }) else ui.row({ w = "full", pad = 16, justify = "end" }, {
                    ui.button({ key = "rsh2-policy-close", text = "Close", onPress = view:Handler(stop) }),
                }),
            })
        end,
    })

    local page = ctx:AddSettingsPage({
        id = "rsh2-policies", title = "Agent permissions", page = "policies",
        description = "Review and edit gateway permission rules.",
        entries = { { id = "rsh2-policy-agent-list", title = "Agent permissions", keywords = "agents policies permissions allow ask deny" } },
        render = function(view)
            local server = active()
            if loadedServer ~= server then
                loadedServer, configured, agents, problem = server, nil, nil, nil
                task.spawn(function() refresh(server) end)
            end
            if not agents then
                return ui.col({ gap = 8 }, {
                    ui.text(problem or "Loading agent permissions…", { wrap = true }),
                    if problem then ui.button({ key = "rsh2-policy-retry", text = "Retry", onPress = view:Handler(function() refresh(server) end) }) else nil,
                })
            end
            local global = copyRules(configured.permissions)
            local rows: { UiNode } = {}
            for _, agent in agents do
                local saved = if type(configured.agents) == "table" then configured.agents[agent.id] else nil
                local explicit = copyRules(if type(saved) == "table" then saved.permissions else nil)
                local description = `{#agent.permissions} rules`
                if #explicit > 0 then description ..= ` · {#explicit} overrides` end
                local previewParts: { string } = {}
                for index, rule in agent.permissions do
                    if index > 2 then break end
                    table.insert(previewParts, `{rule.effect} {rule.action} {rule.resource}`)
                end
                local preview = if #previewParts > 0 then table.concat(previewParts, " · ") else "No rules"
                table.insert(rows, ui.row({ key = "rsh2-policy-agent-" .. agent.id, w = "full", minH = 38,
                    px = 12, py = 4, gap = 8, align = "center", justify = "between" }, {
                    ui.text(agent.name, { weight = "medium" }),
                    ui.text(preview, { color = "text-weak", grow = 1, shrink = true, minW = 0,
                        noWrap = true, truncate = true }),
                    ui.row({ gap = 8, align = "center" }, {
                        ui.text(description, { color = "text-weak" }),
                        ui.button({ key = "rsh2-policy-open-" .. agent.id, text = "View rules",
                            onPress = view:Handler(function() start(server, agent.id, agent.name, explicit, agent.permissions) end) }),
                    }),
                }))
            end
            return ui.col({ w = "full", gap = 10 }, {
                ui.row({ w = "full", justify = "end" }, {
                    ui.button({ key = "rsh2-policy-refresh", text = "Refresh rules",
                        onPress = view:Handler(function() refresh(server) end) }),
                }),
                ui.settingsList({ title = "Gateway rules · all agents" }, {
                    ui.row({ key = "rsh2-policy-global", w = "full", minH = 38, px = 12, py = 4,
                        gap = 8, align = "center", justify = "between" }, {
                        ui.text("Global tool permissions"),
                        ui.row({ gap = 8, align = "center" }, {
                            ui.text(if #global == 0 then "Gateway defaults" else `{#global} configured rules`, { color = "text-weak" }),
                            ui.button({ key = "rsh2-policy-open-global", text = "View rules",
                                onPress = view:Handler(function() start(server, nil, "Global tool permissions", global, global) end) }),
                        }),
                    }),
                }),
                ui.settingsList({ title = "By agent" }, rows),
                ui.text("The effective policy also includes gateway defaults, project and session rules. Rule order and scope determine the final decision.",
                    { color = "text-weak", wrap = true }),
            })
        end,
    })
    changed:Connect(function() page:Refresh() end)
end

return { mount = mount }
