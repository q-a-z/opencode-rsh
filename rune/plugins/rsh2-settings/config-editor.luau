--!strict
local ui = require("@opencode/ui")
local endpoint = "/api/experimental/config/editor/"
type Binding = { server: string, scope: string, directory: string? }
type Row = { name: string, config: any }

local function trim(value: string): string
    return string.match(value, "^%s*(.-)%s*$") or ""
end

local function pairsText(values: any): string
    local lines = {}
    for key, value in values or {} do
        table.insert(lines, key .. "=" .. value)
    end
    table.sort(lines)
    return table.concat(lines, "\n")
end

local function readPairs(input: string): ({ [string]: string }?, string?)
    local values = {}
    for _, line in string.split(input, "\n") do
        if trim(line) ~= "" then
            local key, value = string.match(line, "^([^=]+)=(.*)$")
            if not key or trim(key) == "" then return nil, "Use NAME=value, one entry per line." end
            key = trim(key)
            if values[key] ~= nil then return nil, "Duplicate entry: " .. key end
            values[key] = value
        end
    end
    return values, nil
end

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Layout = ctx:GetService("Layout")
    local Dialog = ctx:GetService("Dialog")
    local System = ctx:GetService("System")

    local function active(): string
        return Servers:Current() or "local"
    end
    local function request(where: Binding, method: HttpMethod, route: string, body: any?): ServerResponse
        return Server:RequestAsync(method, route, body, { server = where.server, directory = where.directory })
    end
    local function problem(res: ServerResponse): string?
        if not res.ok then return res.error or `HTTP {res.status}` end
        return if type(res.json) == "table" and type(res.json.error) == "string" then res.json.error else nil
    end
    local function projects(server: string): { ui.UiSelectOption }
        local res = Server:RequestAsync("GET", "/api/project", nil, { server = server })
        local options: { ui.UiSelectOption } = {}
        if res.ok and type(res.json) == "table" then
            for _, item in res.json.data or res.json do
                local directory = item.canonical
                if type(directory) == "string" and item.id ~= "global"
                    and item.name ~= "Default Project"
                    and not string.match(directory, "[/\\]%.opencode%-rsh[/\\]workspace[/\\][%x%-]+$") then
                    table.insert(options, { value = directory, label = item.name or directory })
                end
            end
        end
        table.sort(options, function(a, b) return a.label < b.label end)
        return options
    end

    local changed = ctx:CreateSignal()
    local name, address = ctx:CreateEditor(""), ctx:CreateEditor("")
    local args, vars, cwd = ctx:CreateEditor(""), ctx:CreateEditor(""), ctx:CreateEditor("")
    local timeout = ctx:CreateEditor("")
    local oauthClient, oauthSecret, oauthScope = ctx:CreateEditor(""), ctx:CreateEditor(""), ctx:CreateEditor("")
    local scope, directory = "global", nil :: string?
    local serverKey: string? = nil
    local options: { ui.UiSelectOption } = {}
    local rows: { Row } = {}
    local busy = false
    local loadVersion = 0
    local pageError: string? = nil
    local formStatus: string? = nil
    local formOK = false
    local draft: { where: Binding, prior: Row?, kind: string, enabled: boolean, oauth: boolean, removing: boolean }? = nil

    local function refresh(where: Binding)
        loadVersion += 1
        local version = loadVersion
        rows, pageError = {}, nil
        changed:Fire()
        if where.scope == "project" and not where.directory then return end
        local res = request(where, "GET", endpoint .. where.scope, nil)
        if version ~= loadVersion or active() ~= where.server then return end
        pageError = problem(res)
        if not pageError then
            for key, value in res.json.mcp or {} do
                table.insert(rows, { name = key, config = value })
            end
            table.sort(rows, function(a, b) return a.name < b.name end)
        end
        changed:Fire()
    end

    local function open(row: Row?, remove: boolean?)
        local config = if row then row.config else {}
        draft = {
            where = { server = active(), scope = scope, directory = if scope == "project" then directory else nil },
            prior = row, kind = config.type or "local", enabled = config.disabled ~= true,
            oauth = config.oauth ~= false, removing = remove == true,
        }
        name:SetText(if row then row.name else "")
        address:SetText(if config.type == "remote" then config.url or "" else (config.command or {})[1] or "")
        args:SetText(table.concat(config.command or {}, "\n", 2))
        vars:SetText(pairsText(if config.type == "remote" then config.headers else config.environment))
        cwd:SetText(config.cwd or "")
        timeout:SetText(if config.timeout and config.timeout.startup then tostring(config.timeout.startup) else "")
        local oauth = if type(config.oauth) == "table" then config.oauth else {}
        oauthClient:SetText(oauth.client_id or "")
        oauthSecret:SetText(oauth.client_secret or "")
        oauthScope:SetText(oauth.scope or "")
        formStatus, formOK = nil, false
        Dialog:Open("rsh2-mcp-edit")
    end

    local function submit(action: string)
        local form = draft
        if not form or busy or not Server:CanWrite() then return end
        formOK = false
        if active() ~= form.where.server then
            formStatus = "The active server changed."; changed:Fire(); return
        end
        if form.where.scope == "project" and not form.where.directory then
            formStatus = "Select the project for this server."; changed:Fire(); return
        end
        local id = if form.prior then form.prior.name else trim(name:Text())
        local config: any = 0 / 0
        if action ~= "remove" then
            if not string.match(id, "^[%w][%w_.-]*$") or #id > 128 then
                formStatus = "Enter an MCP name using letters, numbers, dots, underscores or hyphens."
                changed:Fire(); return
            end
            local value = trim(address:Text())
            if value == "" or (form.kind == "remote" and not string.match(value, "^https?://")) then
                formStatus = if form.kind == "local" then "Enter the executable." else "Enter an HTTP or HTTPS URL."
                changed:Fire(); return
            end
            local pairs, pairError = readPairs(vars:Text())
            if not pairs then formStatus = pairError; changed:Fire(); return end
            local previous = if form.prior then form.prior.config else {}
            config = if previous.type == form.kind then table.clone(previous) else {}
            config.type, config.disabled = form.kind, if form.enabled then nil else true
            local startup = tonumber(trim(timeout:Text()))
            if trim(timeout:Text()) ~= "" and (not startup or startup <= 0 or startup % 1 ~= 0) then
                formStatus = "Startup timeout must be a positive number of milliseconds."
                changed:Fire(); return
            end
            config.timeout = table.clone(config.timeout or {})
            config.timeout.startup = startup
            if next(config.timeout) == nil then config.timeout = nil end
            if form.kind == "local" then
                config.command = { value }
                if args:Text() ~= "" then
                    for _, line in string.split(args:Text(), "\n") do table.insert(config.command, line) end
                end
                config.environment = if next(pairs) then pairs else nil
                local workdir = trim(cwd:Text())
                config.cwd = if workdir ~= "" then workdir else nil
            else
                config.url = value
                config.headers = if next(pairs) then pairs else nil
                local oauth = if type(previous.oauth) == "table" then table.clone(previous.oauth) else {}
                local clientID, secret, scopeText = trim(oauthClient:Text()), oauthSecret:Text(), trim(oauthScope:Text())
                oauth.client_id = if clientID ~= "" then clientID else nil
                oauth.client_secret = if secret ~= "" then secret else nil
                oauth.scope = if scopeText ~= "" then scopeText else nil
                config.oauth = if form.oauth then (if next(oauth) then oauth else nil) else false
            end
        end
        busy, formStatus = true, nil
        changed:Fire()
        local probe = action == "test"
        local res = if probe then request(form.where, "POST", "/api/experimental/mcp/probe", { config = config })
            else request(form.where, "PUT", endpoint .. form.where.scope .. "/mcp",
                { name = id, config = config, create = form.prior == nil })
        busy = false
        if draft == form then
            if probe then
                formOK = res.ok and res.json.status == "connected"
                formStatus = if formOK then "Connected. The server returned its tool catalog."
                    elseif res.ok and res.json.status == "needs_auth" then "The server responded and requires authentication."
                    else problem(res) or "Connection failed."
            elseif problem(res) then
                formStatus = problem(res)
            else
                draft = nil
                Dialog:Close()
                scope, directory = form.where.scope, form.where.directory
                refresh(form.where)
            end
        end
        changed:Fire()
    end

    ctx:AddDialog({
        id = "rsh2-mcp-edit", title = "Configure MCP server", size = "x-large",
        render = function(view)
            local form = draft
            if not form then return nil end
            local remote = form.kind == "remote"
            local target = if form.where.scope == "global" then "All projects" else form.where.directory or "Project"
            local function field(key: string, label: string, editor: Editor, multi: boolean?, secure: boolean?): UiNode
                return ui.col({ w = "full", gap = 4 }, {
                    ui.text(label, { color = "text-weak" }),
                    ui.field({ key = "rsh2-mcp-" .. key, label = label, editor = editor, w = "full",
                        multiline = multi, h = if multi then 72 else nil,
                        mono = true, disabled = busy, secure = secure }),
                })
            end
            local details = if form.removing then {} else {
                if form.prior then nil else ui.select({ key = "rsh2-mcp-form-scope", label = "Scope", value = form.where.scope,
                    options = {{ value = "global", label = "All projects" }, { value = "project", label = "Selected project" }},
                    disabled = busy, onChange = view:Handler(function(event: any)
                        form.where.scope = event.value
                        form.where.directory = if event.value == "project" then directory else nil
                        formStatus = nil; changed:Fire()
                    end) }),
                if not form.prior and form.where.scope == "project" then ui.select({
                    key = "rsh2-mcp-form-project", label = "Project", value = form.where.directory or "", options = options,
                    disabled = busy, onChange = view:Handler(function(event: any)
                        form.where.directory = event.value; formStatus = nil; changed:Fire()
                    end) }) else nil,
                if form.prior then nil else field("name", "Server name", name),
                ui.select({ key = "rsh2-mcp-type", label = "Transport", value = form.kind,
                    options = {{ value = "local", label = "Local (stdio)" }, { value = "remote", label = "Remote (HTTP)" }},
                    disabled = busy, onChange = view:Handler(function(event: any)
                        if event.value == form.kind then return end
                        form.kind = event.value
                        address:SetText(""); vars:SetText(""); args:SetText(""); cwd:SetText("")
                        formStatus = nil; changed:Fire()
                    end) }),
                field("address", if remote then "Server URL" else "Executable", address),
                if remote then nil else field("arguments", "Arguments, one per line", args, true),
                if remote then nil else field("cwd", "Working directory (optional)", cwd),
                field("variables", if remote then "HTTP headers, one NAME=value per line" else "Environment, one NAME=value per line", vars, true),
                field("timeout", "Startup timeout (ms, optional)", timeout),
                ui.row({ gap = 16 }, {
                    ui.switch({ key = "rsh2-mcp-enabled", label = "Enabled", checked = form.enabled, disabled = busy,
                        onChange = view:Handler(function(event: any) form.enabled = event.checked == true; changed:Fire() end) }),
                    if remote then ui.switch({ key = "rsh2-mcp-oauth", label = "OAuth discovery", checked = form.oauth, disabled = busy,
                        onChange = view:Handler(function(event: any) form.oauth = event.checked == true; changed:Fire() end) }) else nil,
                }),
                if remote and form.oauth then field("oauth-client", "OAuth client ID (optional)", oauthClient) else nil,
                if remote and form.oauth then field("oauth-secret", "OAuth client secret (optional)", oauthSecret, false, true) else nil,
                if remote and form.oauth then field("oauth-scope", "OAuth scopes (optional)", oauthScope) else nil,
            }
            return ui.col({ w = "full", h = "full" }, {
                ui.dialogHeader({ title = if form.removing then "Remove " .. name:Text() .. "?" else "MCP server",
                    description = target, hideClose = true }),
                ui.col({ w = "full", grow = 1, shrink = true, minH = 0, scrollY = true, px = 16, gap = 8 }, details),
                ui.col({ w = "full", pad = 16, gap = 8 }, {
                    if formStatus then ui.text(formStatus, { color = if formOK then "text-base" else "text-weak", wrap = true }) else nil,
                    ui.row({ w = "full", gap = 8, justify = "end" }, {
                        if form.removing then nil else ui.button({ key = "rsh2-mcp-test", text = "Test connection",
                            disabled = busy, onPress = view:Handler(function() submit("test") end) }),
                        ui.button({ text = "Cancel", disabled = busy, onPress = view:Handler(function() draft = nil; Dialog:Close() end) }),
                        ui.button({ key = "rsh2-mcp-save", text = if form.removing then "Remove" else "Save",
                            variant = "primary", disabled = busy, onPress = view:Handler(function()
                                submit(if form.removing then "remove" else "save")
                            end) }),
                    }),
                }),
            })
        end,
    })

    local page = ctx:AddSettingsPage({
        id = "rsh2-mcp", title = "MCP", page = "extensions-mcp",
        description = "Configure Local and Remote MCP servers and test their connections.",
        render = function(view)
            local server = active()
            if serverKey ~= server then
                serverKey, scope, directory, options, rows = server, "global", nil, {}, {}
                task.spawn(function()
                    refresh({ server = server, scope = "global" })
                    local found = projects(server)
                    if serverKey == server then options = found; changed:Fire() end
                end)
            end
            local actions: { UiNode } = {
                ui.select({ key = "rsh2-mcp-scope", label = "Scope", value = scope,
                    options = {{ value = "global", label = "All projects" }, { value = "project", label = "Selected project" }},
                    onChange = view:Handler(function(event: any)
                        scope = event.value
                        refresh({ server = server, scope = scope, directory = if scope == "project" then directory else nil })
                    end) }),
                if scope == "project" then ui.select({ key = "rsh2-mcp-project", label = "Project",
                    value = directory or "", options = options, onChange = view:Handler(function(event: any)
                        directory = event.value; refresh({ server = server, scope = "project", directory = directory })
                    end) }) else nil,
                ui.button({ key = "rsh2-mcp-add", text = "Add server", disabled = not Server:CanWrite(),
                    onPress = view:Handler(function() open(nil) end) }),
            }
            local body: { UiNode } = { ui.row({ w = "full", gap = 8, wrap = true }, actions) }
            if pageError then table.insert(body, ui.text(pageError, { wrap = true })) end
            for _, row in rows do
                table.insert(body, ui.settingsRow({ id = "rsh2-mcp-row-" .. row.name, title = row.name,
                    description = (if row.config.type == "local" then "Local" else "Remote") .. (if row.config.disabled then " · Disabled" else "") },
                    ui.row({ gap = 8 }, {
                        ui.button({ text = "Edit", disabled = not Server:CanWrite(), onPress = view:Handler(function() open(row) end) }),
                        ui.button({ text = "Remove", disabled = not Server:CanWrite(), onPress = view:Handler(function() open(row, true) end) }),
                    })))
            end
            return ui.settingsList({ title = "MCP servers" }, body)
        end,
    })
    changed:Connect(function() page:Refresh() end)
    ctx:AddCommand({ id = "rsh2.mcp", title = "Open MCP Settings", run = function() Layout:OpenSettings("rsh2-mcp") end })

    local listKinds = { "commands", "references", "lsp", "formatter" }

    local function section(id: string, title: string, description: string, project: boolean)
        local editor = ctx:CreateEditor("{}")
        local inputs = {}
        for _, nameKey in { "subagent_depth", "buffer", "tokens", "max_lines", "max_bytes", "instructions" } do
            inputs[nameKey] = ctx:CreateEditor("")
        end
        -- Project and extensions also keep the raw JSON field: an lsp server's `environment`,
        -- a formatter's `extensions`, a reference's `branch` have no control here.
        local advanced = id == "project" or id == "extensions"
        local showJson = false
        local adds = {}
        for _, kind in listKinds do
            if advanced then adds[kind] = { name = ctx:CreateEditor(""), value = ctx:CreateEditor("") } end
        end
        local signal = ctx:CreateSignal()
        local key: string? = nil
        local picked: string? = nil
        local selectedHostDirectory: string? = nil
        local choices: { ui.UiSelectOption } = {}
        local ready, pending = false, false
        local status: string? = nil
        local form: any = {}
        local agents: { ui.UiSelectOption } = {}
        local search: { ui.SelectOption } = {}
        local loaded: string? = nil
        local function orNil(value: any): any
            return if type(value) == "table" and next(value) == nil then nil else value
        end
        local function load(server: string)
            ready, pending, status = false, true, nil
            signal:Fire()
            local loc = picked
            local res = request({ server = server, scope = if project then "project" else "global", directory = loc },
                "GET", endpoint .. (if project then "project" else "global"), nil)
            pending, status = false, problem(res)
            if active() == server and picked == loc and not status then
                editor:SetText(res.json.sections[id] or "{}")
                loaded = editor:Text()
                form = res.json.values[id] or {}
                if id == "agents" then
                    inputs.subagent_depth:SetText(if form.subagent_depth ~= nil then tostring(form.subagent_depth) else "")
                    local registry = request({ server = server, scope = "global" }, "GET", "/api/agent", nil)
                    agents = {{ value = "", label = "Gateway default" }}
                    if registry.ok then
                        for _, item in registry.json.data or registry.json do
                            if item.mode ~= "subagent" and not item.hidden then
                                table.insert(agents, { value = item.id, label = item.name or item.id })
                            end
                        end
                    end
                elseif id == "context" then
                    form.compaction = form.compaction or {}
                    local saved = {
                        buffer = form.compaction.buffer,
                        tokens = (form.compaction.keep or {}).tokens,
                        max_lines = (form.tool_output or {}).max_lines,
                        max_bytes = (form.tool_output or {}).max_bytes,
                    }
                    for _, keyName in { "buffer", "tokens", "max_lines", "max_bytes" } do
                        inputs[keyName]:SetText(if saved[keyName] ~= nil then tostring(saved[keyName]) else "")
                    end
                elseif id == "project" then
                    inputs.instructions:SetText(table.concat(form.instructions or {}, "\n"))
                elseif id == "extensions" then
                    search = {
                        { value = "", label = "Gateway default" },
                        { value = "random", label = "Any available provider" },
                        { value = "off", label = "Disabled" },
                    }
                    local providers = request({ server = server, scope = "global" }, "GET", "/api/websearch/provider", nil)
                    if providers.ok then
                        for _, item in providers.json.data or providers.json do
                            if item.id ~= "random" then
                                table.insert(search, { value = item.id, label = item.name or item.id })
                            end
                        end
                    end
                    form.websearch_choice = if form.websearch == nil
                        then ""
                        elseif form.websearch == false then "off"
                        else tostring(form.websearch.provider)
                end
                ready = true
            end
            signal:Fire()
        end
        -- The row's one-line description of an entry: what it points at, not the whole object.
        local function summary(kind: string, entry: any): string
            if type(entry) == "string" then return entry end
            if type(entry) ~= "table" then return "" end
            if kind == "commands" then return entry.template or "" end
            if kind == "references" then return entry.repository or entry.path or "" end
            local command = table.concat(entry.command or {}, " ")
            return command .. (if entry.disabled == true then " · Disabled" else "")
        end
        local function addEntry(kind: string, pair: { name: Editor, value: Editor })
            local entryName = trim(pair.name:Text())
            local value = trim(pair.value:Text())
            if entryName == "" then
                status = "Give the new entry a name."
                signal:Fire()
                return
            end
            local node = form[kind]
            if type(node) ~= "table" then
                node = {}
                form[kind] = node
            end
            if node[entryName] ~= nil then
                status = "There is already a " .. kind .. " entry named " .. entryName
                signal:Fire()
                return
            end
            local command = {}
            for _, word in string.split(value, " ") do
                if trim(word) ~= "" then table.insert(command, trim(word)) end
            end
            if kind == "commands" then
                if value == "" then
                    status = "Give the command a prompt template."
                    signal:Fire()
                    return
                end
                node[entryName] = { template = value }
            elseif kind == "references" then
                if value == "" then
                    status = "Give the reference a path or a URL."
                    signal:Fire()
                    return
                end
                node[entryName] = value
            elseif kind == "lsp" then
                if #command == 0 then
                    status = "Give the language server a command."
                    signal:Fire()
                    return
                end
                node[entryName] = { command = command }
            else
                node[entryName] = if #command > 0 then { command = command } else { disabled = false }
            end
            pair.name:SetText("")
            pair.value:SetText("")
            status = nil
            signal:Fire()
        end
        local function numberValue(keyName: string): number?
            local text = trim(inputs[keyName]:Text())
            if text == "" then return nil end
            local n = tonumber(text)
            if not n or n < 0 or n % 1 ~= 0 then error("Enter whole token counts and limits.") end
            return n
        end
        local function values(): any
            if id == "agents" then
                -- The section owns the `agents` config record now, so it goes back untouched: the
                -- server writes every field of the section, and one a save omits is removed from the file.
                return {
                    default_agent = form.default_agent,
                    subagent_depth = numberValue("subagent_depth"),
                    agents = orNil(form.agents),
                }
            end
            if id == "context" then
                local raw = trim(inputs.buffer:Text())
                local buffer = if string.sub(raw, -1) == "%" then raw else numberValue("buffer")
                local compaction = table.clone(form.compaction)
                compaction.buffer = buffer
                local keep = numberValue("tokens")
                compaction.keep = if keep ~= nil then { tokens = keep } else nil
                local lines, bytes = numberValue("max_lines"), numberValue("max_bytes")
                return {
                    compaction = if next(compaction) then compaction else nil,
                    tool_output = if lines or bytes then { max_lines = lines, max_bytes = bytes } else nil,
                    trajectory_recording = form.trajectory_recording,
                }
            end
            if id == "project" then
                local items = {}
                for _, line in string.split(inputs.instructions:Text(), "\n") do
                    if trim(line) ~= "" then table.insert(items, trim(line)) end
                end
                return {
                    ignore_external_instructions = if form.ignore_external_instructions == true then true else nil,
                    instructions = if #items > 0 then items else nil,
                    references = orNil(form.references),
                    commands = orNil(form.commands),
                }
            end
            local choice = form.websearch_choice
            return {
                lsp = orNil(form.lsp),
                formatter = orNil(form.formatter),
                websearch = if choice == nil or choice == ""
                    then nil
                    elseif choice == "off" then false
                    else { provider = choice },
            }
        end
        local p = ctx:AddSettingsPage({
            id = "rsh2-config-" .. id, title = title, description = description,
            page = if id == "agents" then "agents" elseif id == "project" then "project" elseif id == "extensions" then "extensions-configuration" else nil,
            render = function(view, props)
                local server = active()
                local hostDirectory = if project and props then props.directory else nil
                if key ~= server or (project and selectedHostDirectory ~= hostDirectory) then
                    key, picked, choices, ready, status = server, nil, {}, false, nil
                    selectedHostDirectory = hostDirectory
                    task.spawn(function()
                        if project then
                            if hostDirectory then
                                picked = hostDirectory
                                load(server)
                                return
                            end
                            local found = projects(server)
                            if active() ~= server then return end
                            choices = found
                            if #found > 0 then
                                picked = found[1].value
                                load(server)
                            else
                                status = "No projects found. Add a project to edit its configuration."
                                signal:Fire()
                            end
                        else load(server) end
                    end)
                end
                local disabled = pending or not Server:CanWrite()
                local function field(keyName: string, label: string, hint: string): UiNode
                    return ui.settingsRow({ id = "cfg-" .. keyName, title = label },
                        ui.field({ key = "rsh2-config-" .. keyName, label = label, w = 145, editor = inputs[keyName],
                            placeholder = hint, disabled = disabled }))
                end
                local function toggle(keyName: string, titleText: string): UiNode
                    return ui.settingsRow({ id = "cfg-" .. keyName, title = titleText },
                        ui.switch({ label = titleText, checked = form.compaction[keyName] ~= false, disabled = disabled,
                            onChange = view:Handler(function(event: any)
                                form.compaction[keyName] = event.checked == true; signal:Fire()
                            end) }))
                end
                -- One card per `kind`: a row per entry, and a name/value pair that adds one.
                local function list(kind: string, nameLabel: string, hint: string): { UiNode }
                    local out: { UiNode } = {}
                    local node = form[kind]
                    local names = {}
                    if type(node) == "table" then
                        for entryName in pairs(node) do table.insert(names, entryName) end
                        table.sort(names)
                        for _, entryName in names do
                            local entry = node[entryName]
                            local enabled = type(entry) == "table" and type(entry.command) == "table"
                                and (kind == "lsp" or kind == "formatter")
                            table.insert(out, ui.settingsRow({ id = "cfg-" .. kind .. "-" .. entryName, title = entryName,
                                description = summary(kind, entry) },
                                ui.row({ gap = 8 }, {
                                    if enabled then ui.switch({ label = entryName .. " enabled", checked = entry.disabled ~= true,
                                        disabled = disabled, onChange = view:Handler(function(event: any)
                                            entry.disabled = if event.checked == true then nil else true
                                            signal:Fire()
                                        end) }) else nil,
                                    ui.button({ key = "cfg-" .. kind .. "-remove-" .. entryName, text = "Remove",
                                        disabled = disabled, onPress = view:Handler(function()
                                            node[entryName] = nil
                                            signal:Fire()
                                        end) }),
                                })))
                        end
                    elseif type(node) == "boolean" then
                        table.insert(out, ui.settingsRow({ id = "cfg-" .. kind .. "-all", title = "Use " .. kind,
                            description = if node == false then "Disabled in this configuration." else "Enabled in this configuration." },
                            ui.switch({ label = "Use " .. kind, checked = node, disabled = disabled,
                                onChange = view:Handler(function(event: any)
                                    form[kind] = if event.checked == true then nil else false
                                    signal:Fire()
                                end) })))
                    end
                    local pair = adds[kind]
                    table.insert(out, ui.row({ w = "full", gap = 8, wrap = true }, {
                        ui.field({ key = "cfg-" .. kind .. "-new-name", label = nameLabel, w = 150, editor = pair.name,
                            placeholder = nameLabel, disabled = disabled }),
                        ui.field({ key = "cfg-" .. kind .. "-new-value", label = hint, grow = 1, minW = 220, mono = true,
                            editor = pair.value, placeholder = hint, disabled = disabled }),
                        ui.button({ key = "cfg-" .. kind .. "-add", text = "Add", disabled = disabled,
                            onPress = view:Handler(function() addEntry(kind, pair) end) }),
                    }))
                    return out
                end
                local jsonDirty = advanced and showJson and ready and trim(editor:Text()) ~= trim(loaded or "")
                local function children(...)
                    local nodes = {}
                    for index = 1, select("#", ...) do
                        local node = select(index, ...)
                        if node then table.insert(nodes, node) end
                    end
                    return nodes
                end
                return ui.col({ w = "full", gap = 12 }, children(
                    if project and not ready and not status then ui.text("Loading project configuration…", { color = "text-weak" }) else nil,
                    if project and not hostDirectory then ui.select({ label = "Project", value = picked or "", options = choices,
                        disabled = pending, onChange = view:Handler(function(event: any) picked = event.value; load(server) end) }) else nil,
                    if ready and id == "agents" then ui.settingsList({ title = "Agent defaults" }, {
                        ui.settingsRow({ id = "cfg-default-agent", title = "Default agent" },
                            ui.select({ key = "rsh2-config-default-agent", label = "Default agent", value = form.default_agent or "",
                                options = agents, disabled = disabled, onChange = view:Handler(function(event: any)
                                    form.default_agent = if event.value ~= "" then event.value else nil
                                    signal:Fire()
                                end) })),
                        field("subagent_depth", "Subagent depth", "Gateway default"),
                    }) else nil,
                    if ready and id == "context" then ui.settingsList({ title = "Trajectory" }, {
                        ui.settingsRow({
                            id = "cfg-trajectory-recording", title = "Record trajectory",
                            description = "Records model calls for all sessions on this server. Required for Audit.",
                        }, ui.switch({
                            key = "rsh2-config-trajectory-recording", label = "Record trajectory",
                            checked = form.trajectory_recording ~= false, disabled = disabled,
                            onChange = view:Handler(function(event: any)
                                form.trajectory_recording = event.checked == true; signal:Fire()
                            end),
                        })),
                        if Server:IsLocal() then ui.settingsRow({
                            id = "cfg-trajectory-folder", title = "Trajectory folder",
                        }, ui.button({
                            key = "rsh2-config-open-trajectory-folder", text = "Open folder",
                            onPress = view:Handler(function() System:OpenTrajectoryFolder() end),
                        })) else nil,
                    }) else nil,
                    if ready and id == "context" then ui.settingsList({ title = "Context and tool output" }, {
                        toggle("auto", "Automatic compaction"),
                        toggle("background", "Prepare summaries in background"),
                        field("buffer", "Context buffer", "Tokens or %"),
                        field("tokens", "Retained context", "Tokens"),
                        field("max_lines", "Maximum output lines", "Gateway default"),
                        field("max_bytes", "Maximum output bytes", "Gateway default"),
                    }) else nil,
                    if ready and id == "project" then ui.settingsList({ title = "Instruction policy" }, {
                        ui.settingsRow({
                            id = "cfg-ignore-external-instructions",
                            title = "Ignore external instructions",
                            description = "All sessions in this project skip AGENTS.md, CLAUDE.md and configured instruction files or URLs.",
                        }, ui.switch({
                            key = "rsh2-config-ignore-external-instructions", label = "Ignore external instructions",
                            checked = form.ignore_external_instructions == true, disabled = disabled,
                            onChange = view:Handler(function(event: any)
                                form.ignore_external_instructions = event.checked == true; signal:Fire()
                            end),
                        })),
                    }) else nil,
                    if ready and id == "project" then ui.col({ w = "full", gap = 6 }, {
                        ui.text("Instructions"),
                        ui.text("One file or URL per line. These sources apply when external instructions are allowed.",
                            { wrap = true, color = "text-weak" }),
                        ui.field({ key = "rsh2-config-instructions", label = "Instructions", w = "full", h = 96,
                            multiline = true, mono = true, editor = inputs.instructions,
                            placeholder = "./AGENTS.md", disabled = disabled }),
                    }) else nil,
                    if ready and id == "project" then ui.settingsList({ title = "References" },
                        list("references", "Name", "Local path or git URL")) else nil,
                    if ready and id == "project" then ui.settingsList({ title = "Slash commands" },
                        list("commands", "Command", "Prompt template")) else nil,
                    if ready and id == "extensions" then ui.settingsList({ title = "Web search" }, {
                        ui.settingsRow({ id = "cfg-websearch", title = "Provider",
                            description = "Which provider answers web search calls." },
                            ui.select({ key = "cfg-websearch-select", label = "Provider", value = form.websearch_choice or "",
                                options = search, disabled = disabled, onChange = view:Handler(function(event: any)
                                    form.websearch_choice = event.value
                                    signal:Fire()
                                end) })),
                    }) else nil,
                    if ready and id == "extensions" then ui.settingsList({ title = "Language servers" },
                        list("lsp", "Server", "Command and arguments")) else nil,
                    if ready and id == "extensions" then ui.settingsList({ title = "Formatters" },
                        list("formatter", "Formatter", "Command and arguments")) else nil,
                    if ready and advanced then ui.button({ key = "rsh2-config-advanced-" .. id,
                        text = if showJson then "Hide advanced JSON" else "Show advanced JSON",
                        onPress = view:Handler(function() showJson = not showJson; signal:Fire() end) }) else nil,
                    if ready and advanced and showJson then ui.field({ key = "rsh2-config-input-" .. id, label = "Configuration (JSON)",
                        editor = editor, w = "full", h = 340, multiline = true, mono = true,
                        disabled = disabled }) else nil,
                    if ready and advanced and showJson then ui.text(if jsonDirty
                        then "This JSON changed since it was loaded, so Save writes it as-is and ignores the fields above."
                        else "Advanced: fields with no control above, such as a language server's environment, go here.",
                        { wrap = true, color = "text-weak" }) else nil,
                    if status then ui.text(status, { wrap = true }) else nil,
                    if ready then ui.button({ key = "rsh2-config-save-" .. id, text = "Save",
                        disabled = pending or not Server:CanWrite(), onPress = view:Handler(function()
                            if active() ~= server then return end
                            local payload: any = { section = id }
                            if jsonDirty then
                                payload.text = editor:Text()
                            else
                                local valid, result = pcall(values)
                                if not valid then status = tostring(result); signal:Fire(); return end
                                payload.values = if next(result) == nil then nil else result
                                if not payload.values then payload.text = "{}" end
                            end
                            pending, status = true, nil
                            signal:Fire()
                            local level = if project then "project" else "global"
                            local result = request({ server = server, scope = level, directory = picked }, "PUT",
                                endpoint .. level .. "/section", payload)
                            pending, status = false, problem(result) or "Saved"
                            signal:Fire()
                        end) }) else nil
                ))
            end,
        })
        signal:Connect(function() p:Refresh() end)
    end

    section("agents", "Agent Defaults", "Configure default_agent and subagent_depth for all projects.", false)
    section("context", "Context", "Configure compaction (automatic, background, buffer and retained tokens) and tool_output limits.", false)
    section("project", "Project Configuration", "Configure instructions, references and slash commands for the selected project.", true)
    section("extensions", "Extension Configuration", "Configure web search, language servers (lsp) and formatters.", false)
end

return { mount = mount }
