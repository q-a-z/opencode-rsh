--!strict
local ui = require("@opencode/ui")
local endpoint = "/api/experimental/config/agent-roles"
local editorEndpoint = "/api/experimental/config/editor/global"
local sectionEndpoint = "/api/experimental/config/editor/global/section"

type Settings = { disabled: boolean?, model: string?, instructions: string? }
type Role = { id: string, name: string, description: string, instructions: string, settings: Settings }
type Draft = { server: string, role: Role, disabled: boolean }
--- A primary agent (Build, Plan, or one the settings file adds), with the settings file's override of it
--- and the model the server resolves for it today.
type Agent = { id: string, name: string, description: string?, disabled: boolean, model: string?, steps: number?,
    effective: string? }
type AgentDraft = { server: string, agent: Agent, disabled: boolean }

local function agentText(agent: Agent): string
    local parts: { string } = {}
    if agent.disabled then table.insert(parts, "Disabled") end
    if agent.model then table.insert(parts, "Model · " .. agent.model) else
        if agent.effective then table.insert(parts, "Model · " .. agent.effective .. " (inherited)") end
    end
    if agent.steps then table.insert(parts, "Steps · " .. tostring(agent.steps)) end
    return if #parts > 0 then table.concat(parts, " · ") else "No overrides in the settings file"
end

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Layout = ctx:GetService("Layout")
    local Dialog = ctx:GetService("Dialog")
    local changed = ctx:CreateSignal()
    local model = ctx:CreateEditor("")
    local instructions = ctx:CreateEditor("")
    local serverKey: string? = nil
    local rows: { Role }? = nil
    local pageError: string? = nil
    local formError: string? = nil
    local draft: Draft? = nil
    local saving = false

    local function active(): string
        return Servers:Current() or "local"
    end

    local function refresh(server: string)
        local res = Server:RequestAsync("GET", endpoint, nil, { server = server })
        if serverKey ~= server then return end
        if res.ok and type(res.json) == "table" then
            rows, pageError = res.json :: any, nil
        else
            rows, pageError = nil, res.error or `HTTP {res.status}`
        end
        changed:Fire()
    end

    local function close()
        draft, formError = nil, nil
        Dialog:Close()
    end

    local function save(reset: boolean)
        local current = draft
        if not current or saving or not Server:CanWrite() then return end
        if current.server ~= active() then
            formError = "The active server changed. Reopen this role to edit it."
            changed:Fire()
            return
        end
        local reference = string.match(model:Text(), "^%s*(.-)%s*$") or ""
        local validModel = string.match(reference, "^[^/%s#]+/[^%s#]+$")
            or string.match(reference, "^[^/%s#]+/[^%s#]+#[^%s#]+$")
        if not reset and reference ~= "" and not validModel then
            formError = "Use provider/model or provider/model#variant."
            changed:Fire()
            return
        end
        local prompt = string.match(instructions:Text(), "^%s*(.-)%s*$") or ""
        local settings = {
            disabled = if current.disabled then true else nil,
            model = if reference ~= "" then reference else nil,
            instructions = if prompt ~= "" and prompt ~= current.role.instructions then prompt else nil,
        }
        saving, formError = true, nil
        changed:Fire()
        -- Rune's data bridge writes a nonfinite number as JSON null.
        local value = if reset or next(settings) == nil then 0 / 0 else settings
        local res = Server:RequestAsync("PATCH", "/api/experimental/config",
            { agent_roles = { [current.role.id] = value } }, { server = current.server })
        saving = false
        if draft == current then
            if res.ok then close() else formError = res.error or `HTTP {res.status}` end
        end
        changed:Fire()
        if res.ok and serverKey == current.server then refresh(current.server) end
    end

    -- The settings file's `agents` section as a whole: the primary-agent dialog edits one entry of it and
    -- saves the section back, because a section save replaces every field the server knows about it.
    local agentModel, agentSteps = ctx:CreateEditor(""), ctx:CreateEditor("")
    local primary: { Agent }? = nil
    local section: any = nil
    local agentDraft: AgentDraft? = nil
    local agentError: string? = nil

    -- Both shapes a model can take here: the settings file's `providerID`/`model` and the registry's
    -- `providerID`/`id` (`Model.Ref`), and either can be the `provider/model#variant` string instead.
    local function modelText(value: any): string
        if type(value) == "string" then return value end
        if type(value) ~= "table" then return "" end
        local id = if type(value.model) == "string" then value.model elseif type(value.id) == "string" then value.id else ""
        if id == "" then return "" end
        local text = tostring(value.providerID or "") .. "/" .. id
        return if type(value.variant) == "string" and value.variant ~= "" then text .. "#" .. value.variant else text
    end

    local function refreshAgents(server: string)
        local res = Server:RequestAsync("GET", editorEndpoint, nil, { server = server })
        if serverKey ~= server then return end
        if not res.ok or type(res.json) ~= "table" then
            section, primary, agentError = nil, nil, res.error or `HTTP {res.status}`
            changed:Fire()
            return
        end
        agentError = nil
        local values = res.json.values
        section = if type(values) == "table" and type(values.agents) == "table" then values.agents else {}
        local configured = if type(section.agents) == "table" then section.agents else {}
        local listed: { Agent } = {}
        local registry = Server:RequestAsync("GET", "/api/agent", nil, { server = server })
        if registry.ok then
            for _, item in registry.json.data or registry.json do
                local id = item.id
                if type(id) == "string" and not item.hidden and (item.mode == "primary" or item.mode == "all") then
                    local saved = if type(configured[id]) == "table" then configured[id] else {}
                    local override = modelText(saved.model)
                    local uses = modelText(item.model)
                    table.insert(listed, { id = id, name = item.name or id, description = item.description,
                        disabled = saved.disabled == true, model = if override ~= "" then override else nil,
                        steps = saved.steps, effective = if uses ~= "" then uses else nil })
                end
            end
        end
        -- An agent the file disables is absent from the registry; keep it here so it can be turned back on.
        for id, saved in configured do
            local known = false
            for _, item in listed do
                if item.id == id then known = true end
            end
            if not known and type(saved) == "table" and saved.disabled == true then
                local text = modelText(saved.model)
                table.insert(listed, { id = id, name = id, description = saved.description, disabled = true,
                    model = if text ~= "" then text else nil, steps = saved.steps, effective = nil })
            end
        end
        table.sort(listed, function(a, b) return a.id < b.id end)
        primary = listed
        changed:Fire()
    end

    local function openAgent(server: string, agent: Agent)
        agentDraft = { server = server, agent = agent, disabled = agent.disabled == true }
        agentError = nil
        agentModel:SetText(agent.model or "")
        agentSteps:SetText(if agent.steps ~= nil then tostring(agent.steps) else "")
        Dialog:Open("agent-primary-editor")
    end

    local function closeAgent()
        agentDraft, agentError = nil, nil
        Dialog:Close()
    end

    local function saveAgent(reset: boolean)
        local current = agentDraft
        if not current or saving or not Server:CanWrite() then return end
        if current.server ~= active() then
            agentError = "The active server changed. Reopen this agent to edit it."
            changed:Fire()
            return
        end
        local reference = string.match(agentModel:Text(), "^%s*(.-)%s*$") or ""
        local validModel = string.match(reference, "^[^/%s#]+/[^%s#]+$")
            or string.match(reference, "^[^/%s#]+/[^%s#]+#[^%s#]+$")
        if not reset and reference ~= "" and not validModel then
            agentError = "Use provider/model or provider/model#variant."
            changed:Fire()
            return
        end
        local stepsText = string.match(agentSteps:Text(), "^%s*(.-)%s*$") or ""
        local steps = tonumber(stepsText)
        if not reset and stepsText ~= "" and (not steps or steps < 1 or steps % 1 ~= 0) then
            agentError = "Enter a whole step count of 1 or more, or leave it empty."
            changed:Fire()
            return
        end
        local base: any = if type(section) == "table" then section else {}
        local payload: any = table.clone(base)
        local record: any = if type(payload.agents) == "table" then table.clone(payload.agents) else {}
        local prior = record[current.agent.id]
        local entry: any = if type(prior) == "table" then table.clone(prior) else {}
        if reset then
            record[current.agent.id] = nil
        else
            entry.model = if reference ~= "" then reference else nil
            entry.disabled = if current.disabled then true else nil
            entry.steps = if steps and steps >= 1 then steps else nil
            record[current.agent.id] = if next(entry) == nil then nil else entry
        end
        payload.agents = if next(record) == nil then nil else record
        saving, agentError = true, nil
        changed:Fire()
        local res = Server:RequestAsync("PUT", sectionEndpoint, { section = "agents", values = payload },
            { server = current.server })
        saving = false
        if agentDraft == current then
            if res.ok then closeAgent() else agentError = res.error or `HTTP {res.status}` end
        end
        changed:Fire()
        if res.ok and serverKey == current.server then refreshAgents(current.server) end
    end

    ctx:AddDialog({
        id = "agent-primary-editor",
        title = "Configure primary agent",
        size = "large",
        render = function(view)
            local current = agentDraft
            if not current then return nil end
            local agent = current.agent
            return ui.col({ w = "full", h = "full" }, {
                ui.dialogHeader({ title = agent.name, description = agent.description or agent.id, hideClose = true }),
                ui.col({ w = "full", px = 16, gap = 10, grow = 1, shrink = true, minH = 0 }, {
                    ui.switch({ key = "rsh2-agent-enabled", label = "Available in the composer",
                        checked = not current.disabled, disabled = saving,
                        onChange = view:Handler(function(event: any)
                            current.disabled = event.checked ~= true
                            changed:Fire()
                        end) }),
                    ui.field({ key = "rsh2-agent-model", label = "Model override", w = "full",
                        placeholder = "provider/model — leave empty to inherit", editor = agentModel, disabled = saving }),
                    ui.field({ key = "rsh2-agent-steps", label = "Step limit", w = 140,
                        placeholder = "No limit", editor = agentSteps, disabled = saving }),
                    ui.text(if agent.effective ~= nil
                        then "Without an override this agent runs on " .. agent.effective .. ". Overrides go to the global settings file and apply to every project."
                        else "Overrides go to the global settings file and apply to every project.", { wrap = true }),
                    if current.disabled then ui.text("New sessions cannot pick this agent. If it is the default agent, set another default in Settings › Agent Defaults.",
                        { wrap = true }) else nil,
                }),
                ui.col({ w = "full", pad = 16, gap = 8 }, {
                    if agentError then ui.text(agentError, { wrap = true }) else nil,
                    ui.row({ w = "full", gap = 8, justify = "end" }, {
                        ui.button({ key = "rsh2-agent-reset", text = "Restore defaults", disabled = saving,
                            onPress = view:Handler(function() saveAgent(true) end) }),
                        ui.button({ key = "rsh2-agent-cancel", text = "Cancel", disabled = saving, onPress = view:Handler(closeAgent) }),
                        ui.button({ key = "rsh2-agent-save", text = "Save", variant = "primary", disabled = saving,
                            onPress = view:Handler(function() saveAgent(false) end) }),
                    }),
                }),
            })
        end,
    })
    ctx:AddDialog({
        id = "agent-role-editor",
        title = "Configure agent role",
        size = "large",
        render = function(view)
            local current = draft
            if not current then return nil end
            local role = current.role
            return ui.col({ w = "full", h = "full" }, {
                ui.dialogHeader({ title = role.name, description = role.description, hideClose = true }),
                ui.col({ w = "full", px = 16, gap = 10, grow = 1, shrink = true, minH = 0 }, {
                    ui.switch({ key = "rsh2-role-enabled", label = "Enabled in composer and as a subagent",
                        checked = not current.disabled, disabled = saving,
                        onChange = view:Handler(function(event: any)
                            current.disabled = event.checked ~= true
                            changed:Fire()
                        end),
                    }),
                    ui.field({ key = "rsh2-role-model", label = "Model override", w = "full",
                        placeholder = "provider/model — leave empty to inherit", editor = model, disabled = saving }),
                    ui.field({ key = "rsh2-role-instructions", label = "Role instructions", w = "full",
                        grow = 1, shrink = true, minH = 0, editor = instructions, multiline = true, disabled = saving }),
                }),
                ui.col({ w = "full", pad = 16, gap = 8 }, {
                    if formError then ui.text(formError, { wrap = true }) else nil,
                    if current.disabled then ui.text("Sessions using this role must select another agent to continue.", { wrap = true }) else nil,
                    ui.row({ w = "full", gap = 8, justify = "end" }, {
                        ui.button({ key = "rsh2-role-reset", text = "Restore defaults", disabled = saving,
                            onPress = view:Handler(function() save(true) end) }),
                        ui.button({ key = "rsh2-role-cancel", text = "Cancel", disabled = saving, onPress = view:Handler(close) }),
                        ui.button({ key = "rsh2-role-save", text = "Save", variant = "primary", disabled = saving,
                            onPress = view:Handler(function() save(false) end) }),
                    }),
                }),
            })
        end,
    })

    local page = ctx:AddSettingsPage({
        id = "rsh2-agent-roles",
        title = "Agents",
        description = "Configure the primary agents and the roles available in the composer and to other agents.",
        entries = {
            { id = "rsh2-agent-primary-list", title = "Primary agents", keywords = "agents build plan model steps default" },
            { id = "rsh2-agent-roles-list", title = "Agent roles", keywords = "agents roles subagents delegation model instructions" },
        },
        render = function(view)
            local server = active()
            if serverKey ~= server then
                serverKey, rows, pageError, primary, agentError = server, nil, nil, nil, nil
                task.spawn(function()
                    refresh(server)
                    refreshAgents(server)
                end)
            end
            if not rows and not primary then
                return ui.col({ gap = 8 }, {
                    ui.text(pageError or agentError or "Loading agents…", { wrap = true }),
                    if pageError or agentError then ui.button({ text = "Retry",
                        onPress = view:Handler(function()
                            refresh(server)
                            refreshAgents(server)
                        end) }) else nil,
                })
            end
            local agents: { UiNode } = {}
            local rolesById: { [string]: Role } = {}
            local runtimeById: { [string]: Agent } = {}
            for _, role in rows or {} do
                rolesById[role.id] = role
            end
            if primary then
                for _, agent in primary do
                    runtimeById[agent.id] = agent
                    if rolesById[agent.id] then continue end
                    table.insert(agents, ui.settingsRow({
                        id = "rsh2-agent-" .. agent.id, title = agent.name,
                        description = agentText(agent),
                    }, ui.button({
                        key = "rsh2-agent-edit-" .. agent.id, text = "Configure", disabled = not Server:CanWrite() or saving,
                        onPress = view:Handler(function() openAgent(server, agent) end),
                    })))
                end
            end
            local elements: { UiNode } = {}
            if rows then
                for _, role in rows do
                    local runtime = runtimeById[role.id]
                    local description = if role.settings.disabled then "Disabled · " .. role.description else role.description
                    if runtime and (runtime.disabled or runtime.model or runtime.steps) then
                        description ..= "\n" .. agentText(runtime)
                    end
                    table.insert(elements, ui.settingsRow({
                        id = "rsh2-role-" .. role.id, title = role.name,
                        description = description,
                    }, ui.row({ gap = 8, wrap = true }, {
                        if runtime then ui.button({
                            key = "rsh2-agent-edit-" .. role.id, text = "Primary settings", disabled = not Server:CanWrite() or saving,
                            onPress = view:Handler(function() openAgent(server, runtime) end),
                        }) else nil,
                        ui.button({
                            key = "rsh2-role-edit-" .. role.id, text = "Configure role", disabled = not Server:CanWrite() or saving,
                            onPress = view:Handler(function()
                                draft = { server = server, role = role, disabled = role.settings.disabled == true }
                                formError = nil
                                model:SetText(role.settings.model or "")
                                instructions:SetText(role.settings.instructions or role.instructions)
                                Dialog:Open("agent-role-editor")
                            end),
                        }),
                    })))
                end
            end
            return ui.col({ w = "full", gap = 14 }, {
                if #agents > 0 then ui.settingsList({ title = "Primary-only agents" }, agents) else nil,
                if #elements > 0 then ui.settingsList({ title = "Agent roles" }, elements) else nil,
                if pageError or agentError then ui.button({ text = "Retry loading agents",
                    onPress = view:Handler(function() refresh(server); refreshAgents(server) end) }) else nil,
            })
        end,
    })
    changed:Connect(function() page:Refresh() end)
    ctx:AddCommand({ id = "rsh2.agents", title = "Open Agent Settings", run = function() Layout:OpenSettings("rsh2-agent-roles") end })
end

return { mount = mount }
