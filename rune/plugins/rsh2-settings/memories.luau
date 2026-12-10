--!strict
local ui = require("@opencode/ui")
local GraphView = require("./memory-graph")
local endpoint = "/api/experimental/rsh/memory"
local pageSize = 32

type Node = GraphView.Node
type Graph = GraphView.Graph
type Edge = GraphView.Edge
type Form = { kind: "new" | "edit" | "link" | "delete", id: string?, to: string? }

local function caption(node: Node): string
    local first = node.text:match("%C+") or node.text
    return (if node.pinned then "★ " else "") .. first
end

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Layout = ctx:GetService("Layout")
    local Dialog = ctx:GetService("Dialog")
    local changed = ctx:CreateSignal()
    local editor = ctx:CreateEditor("")
    local search = ctx:CreateEditor("")
    local serverKey: string? = nil
    local scopeChoice = "all"
    local projectOptions: { ui.UiSelectOption } = { { value = "all", label = "All memories" }, { value = "global", label = "Global" } }
    local projectNames: { [string]: string } = { global = "Global" }
    local graph: Graph? = nil
    local byId: { [string]: Node } = {}
    local graphVersion = 0
    local selected: string? = nil
    local pageIndex = 1
    local form: Form? = nil
    local busy = false
    local errorText: string? = nil
    local resultText: string? = nil
    local serial = 0
    local nodeKind = "fact"
    local canvas: any

    local function loadProjects(server: string)
        local result = Server:RequestAsync("GET", "/api/project?archived=true", nil, { server = server })
        if serverKey ~= server or not result.ok or type(result.json) ~= "table" then return end
        local options: { ui.UiSelectOption } = { { value = "all", label = "All memories" }, { value = "global", label = "Global" } }
        local names: { [string]: string } = { global = "Global" }
        for _, item in result.json.data or result.json do
            if type(item.id) == "string" and item.id ~= "global" then
                local name = if type(item.name) == "string" and item.name ~= "" then item.name else item.canonical or item.id
                table.insert(options, { value = item.id, label = name })
                names["project:" .. item.id] = name
            end
        end
        table.sort(options, function(a, b)
            if a.value == "all" then return true end
            if b.value == "all" then return false end
            if a.value == "global" then return true end
            if b.value == "global" then return false end
            return a.label < b.label
        end)
        projectOptions, projectNames = options, names
        changed:Fire()
    end

    local function scopeOfAction(action: any): string
        local id = action.id or action.from
        local node = if type(id) == "string" then byId[id] else nil
        if node then return node.scope or "global" end
        return if scopeChoice == "all" then "global" elseif scopeChoice == "global" then "global" else "project:" .. scopeChoice
    end

    local function request(server: string, action: any?, query: string?)
        serial += 1
        local sequence = serial
        busy, errorText = true, nil
        changed:Fire()
        local params: { string } = {}
        local scope = if action then scopeOfAction(action) else scopeChoice
        if scope == "all" then table.insert(params, "scope=all")
        elseif scope ~= "global" then table.insert(params, "projectID=" .. Server:EncodeUri(scope:sub(9))) end
        if query and query ~= "" then table.insert(params, "text=" .. Server:EncodeUri(query)) end
        local path = endpoint .. (if #params > 0 then "?" .. table.concat(params, "&") else "")
        local result = Server:RequestAsync(if action then "POST" else "GET", path, action, { server = server })
        if sequence ~= serial or serverKey ~= server then return end
        busy = false
        if result.ok and type(result.json) == "table" then
            local loaded = result.json :: Graph
            if action then form = nil end
            if action and action.type == "delete" then selected = nil end
            if action then
                request(server, nil, search:Text())
                return
            end
            graph, byId = loaded, {}
            graphVersion += 1
            for _, node in loaded.nodes do byId[node.id] = node end
        else
            errorText = (if type(result.json) == "table" then result.json.message else nil) or result.error or `HTTP {result.status}`
        end
        changed:Fire()
    end

    local function begin(kind: "new" | "edit" | "link" | "delete", node: Node?)
        form = { kind = kind, id = if node then node.id else nil }
        nodeKind = if node then node.kind or "fact" else "fact"
        editor:SetText(if kind == "edit" and node then node.text else "")
        if kind ~= "delete" then editor:Focus() end
        changed:Fire()
    end

    local function clearSelectedScope(server: string)
        if busy or not Server:CanWrite() then return end
        local choice = scopeChoice
        local name = if choice == "all" then "all memories" elseif choice == "global" then "Global memories" else projectNames["project:" .. choice] or choice
        if not Dialog:ConfirmAsync({
            title = if choice == "all" then "Clear all memory?" elseif choice == "global" then "Clear global memory?" else "Clear project memory?",
            body = if choice == "all" then "Delete Global memories and every project's memories and Dreaming results? This cannot be undone."
                else `Delete all memories and Dreaming results in {name}? This cannot be undone. Other memory scopes will remain.`,
            confirmLabel = "Clear memory", destructive = true,
        }) then return end
        if busy or serverKey ~= server or scopeChoice ~= choice or not Server:CanWrite() then return end
        serial += 1
        local sequence = serial
        busy, errorText, resultText = true, nil, nil
        changed:Fire()
        local path = endpoint .. "/clear" .. (if choice == "all" then "?scope=all" elseif choice == "global" then "" else "?projectID=" .. Server:EncodeUri(choice))
        local result = Server:RequestAsync("POST", path, nil, { server = server })
        if sequence ~= serial or serverKey ~= server then return end
        busy = false
        if result.ok then
            selected, form, pageIndex = nil, nil, 1
            canvas.reset()
            resultText = `Cleared {name}.`
            request(server, nil, search:Text())
            return
        end
        errorText = (if type(result.json) == "table" then result.json.message else nil) or result.error or `HTTP {result.status}`
        changed:Fire()
    end

    local function choose(id: string)
        local active = form
        if active and active.kind == "link" and active.id ~= id then
            active.to = id
        else
            selected = id
        end
        changed:Fire()
    end

    canvas = GraphView.mount(ctx, function() changed:Fire() end, choose)

    local function submitSearch()
        local server = serverKey
        if not server or busy then return end
        pageIndex = 1
        request(server, nil, search:Text())
    end

    -- TextInput submits through the editor's signal. ui.field's onSubmit prop does not
    -- dispatch a view handler on the desktop host.
    search.Submitted:Connect(submitSearch)

    local page = ctx:AddSettingsPage({
        id = "rsh-memory-graph",
        title = "Graph Memories",
        render = function(view, props)
            local server = Servers:Current() or "local"
            if serverKey ~= server then
                serial += 1
                serverKey, graph, form, selected, errorText = server, nil, nil, nil, nil
                scopeChoice, byId = "all", {}
                projectOptions = { { value = "all", label = "All memories" }, { value = "global", label = "Global" } }
                projectNames = { global = "Global" }
                canvas.reset()
                pageIndex = 1
                busy = true
                task.spawn(function() request(server) end)
                task.spawn(function() loadProjects(server) end)
            end
            local current = graph
            local controls = ui.row({ gap = 7, w = "full", wrap = true, align = "center" }, {
                ui.field({ key = "rsh-memory-search", grow = 1, minW = 180, editor = search,
                    label = "Search memories", placeholder = "Search memories" }),
                if search:Text() ~= "" then ui.iconButton({ key = "rsh-memory-clear-search", icon = "close",
                    label = "Clear search", help = "Clear search", disabled = busy,
                    onPress = view:Handler(function() search:SetText(""); request(server) end) }) else nil,
                ui.iconButton({ key = "rsh-memory-search-submit", icon = "search", label = "Search",
                    help = "Search", disabled = busy, onPress = view:Handler(submitSearch) }),
                ui.select({ key = "rsh-memory-project", label = "Project", value = scopeChoice, options = projectOptions,
                    onChange = view:Handler(function(event: any)
                        if type(event.value) ~= "string" or event.value == scopeChoice then return end
                        scopeChoice = event.value
                        pageIndex, selected, form = 1, nil, nil
                        canvas.reset()
                        request(server, nil, search:Text())
                    end) }),
                ui.button({ key = "rsh-memory-clear-scope", text = if scopeChoice == "all" then "Clear all memory" elseif scopeChoice == "global" then "Clear global memory" else "Clear project memory",
                    variant = "danger", disabled = busy or not Server:CanWrite(),
                    onPress = view:Handler(function() clearSelectedScope(server) end) }),
                ui.button({ key = "rsh-memory-add", text = "New memory", variant = "primary", disabled = busy or not Server:CanWrite(),
                    onPress = view:Handler(function() begin("new") end) }),
                ui.iconButton({ key = "rsh-memory-test", icon = "bolt", label = "Test connection",
                    help = "Test connection", disabled = busy or not Server:CanWrite(),
                    onPress = view:Handler(function()
                        busy, errorText, resultText = true, nil, nil
                        changed:Fire()
                        local result = Server:RequestAsync("POST", endpoint .. "/maintenance", { action = "test" }, { server = server })
                        busy = false
                        if result.ok then resultText = "Embedding connection verified"
                        else errorText = (if type(result.json) == "table" then result.json.message else nil) or result.error or "Embedding test failed" end
                        changed:Fire()
                    end) }),
                ui.iconButton({ icon = "settings", label = "Memory settings", help = "Memory settings",
                    onPress = view:Handler(function() Layout:OpenSettings("rsh-memory-settings") end) }),
                ui.iconButton({ key = "rsh-memory-refresh", icon = "refresh", label = "Refresh",
                    help = "Refresh", disabled = busy,
                    onPress = view:Handler(function() request(server) end) }),
            })
            if not current then
                return ui.col({ gap = 10 }, { controls, ui.text(errorText or "Loading memories…", { wrap = true }) })
            end
            local viewport, visible, filteredEdges, graphMode = canvas.render(view, current, selected, props.width, byId)
            local nodes: { UiNode } = { controls }
            if errorText then table.insert(nodes, ui.text(errorText, { wrap = true })) end
            if resultText then table.insert(nodes, ui.text(resultText, { wrap = true })) end
            local active = form
            if active then
                local formTitle = if active.kind == "new" then "New memory · " .. (if scopeChoice == "all" or scopeChoice == "global" then "Global" else projectNames["project:" .. scopeChoice] or scopeChoice) elseif active.kind == "edit" then "Edit memory"
                    elseif active.kind == "link" then "Link memories" else "Delete this memory and its links?"
                local editField = if active.kind == "delete" then nil else ui.field({
                    key = "rsh-memory-editor", w = "full", editor = editor, multiline = active.kind ~= "link",
                    minH = if active.kind == "link" then 30 else 76,
                    label = if active.kind == "link" then "Relationship" else "Memory",
                    placeholder = if active.kind == "link" then "Relationship" else "Memory",
                })
                table.insert(nodes, ui.col({ w = "full", gap = 8, pad = 12, radius = 8, fill = "surface-hover" }, {
                    ui.text(formTitle, { weight = "semibold" }),
                    if active.kind == "link" then ui.text(if active.to and byId[active.to] then "To: " .. caption(byId[active.to]) else "Select a second memory in the graph or list.", { wrap = true }) else nil,
                    editField,
                    if active.kind == "new" or active.kind == "edit" then ui.select({
                        key = "memory-node-kind", label = "Memory kind", value = nodeKind, options = {
                            { value = "fact", label = "Fact" }, { value = "entity", label = "Entity" },
                            { value = "preference", label = "Preference" }, { value = "decision", label = "Decision" },
                        },
                        onChange = view:Handler(function(event: any)
                            if type(event.value) == "string" then nodeKind = event.value; changed:Fire() end
                        end),
                    }) else nil,
                    ui.row({ gap = 8 }, {
                        ui.button({ key = "rsh-memory-cancel", text = "Cancel", disabled = busy, onPress = view:Handler(function() form = nil; changed:Fire() end) }),
                        ui.button({ key = "rsh-memory-save", text = if active.kind == "delete" then "Delete" else "Save",
                            variant = if active.kind == "delete" then "danger" else "primary", disabled = busy,
                            onPress = view:Handler(function()
                                local value = editor:Text()
                                if active.kind ~= "delete" and value:match("^%s*$") then
                                    errorText = "Enter a value before saving."
                                    changed:Fire()
                                    return
                                end
                                if active.kind == "link" then
                                    if not active.to then
                                        errorText = "Select a second memory."
                                        changed:Fire()
                                        return
                                    end
                                    request(server, { type = "link", from = active.id, to = active.to, relation = value })
                                else
                                    request(server, { type = if active.kind == "new" then "add" else active.kind, id = active.id, text = value, kind = nodeKind })
                                end
                            end) }),
                    }),
                }))
            end
            table.insert(nodes, viewport)
            local detail = if selected then byId[selected] else nil
            if detail then
                local node = detail
                local relationships: { Edge } = {}
                for _, edge in filteredEdges do
                    local otherId = if edge.from == node.id then edge.to elseif edge.to == node.id then edge.from else nil
                    if otherId and byId[otherId] then table.insert(relationships, edge) end
                end
                local function edgeKey(edge: Edge): string
                    return `rsh-memory-edge-{edge.from}-{edge.to}-{edge.relation}`
                end
                local function relationshipRow(edge: Edge): UiNode
                    local other = byId[if edge.from == node.id then edge.to else edge.from]
                    return ui.settingsRow({
                        id = edgeKey(edge),
                        title = (if edge.from == node.id then "→ " else "← ") .. edge.relation, description = caption(other),
                    }, ui.row({ gap = 6 }, {
                        ui.button({ text = "Open", onPress = view:Handler(function() choose(other.id) end) }),
                        if not edge.computed then ui.button({ text = "Unlink", disabled = busy or not Server:CanWrite(), onPress = view:Handler(function()
                            request(server, { type = "unlink", from = edge.from, to = edge.to, relation = edge.relation })
                        end) }) else nil,
                    }))
                end
                local relationshipList: UiNode? = nil
                if #relationships > 24 then
                    relationshipList = ui.col({ w = "full", gap = 6 }, {
                        ui.text("Relationships", { weight = "semibold" }),
                        ui.virtualList({ key = "rsh-memory-relationships", w = "full", h = 300,
                            count = #relationships, estimatedRowHeight = 52,
                            version = `{graphVersion}:{node.id}:{#relationships}:{busy}`,
                            rowKey = function(index) return edgeKey(relationships[index]) end,
                            renderRow = function(index) return relationshipRow(relationships[index]) end,
                        }),
                    })
                elseif #relationships > 0 then
                    local rows: { UiNode } = {}
                    for _, edge in relationships do table.insert(rows, relationshipRow(edge)) end
                    relationshipList = ui.settingsList({ title = "Relationships" }, rows)
                end
                table.insert(nodes, ui.col({ w = "full", gap = 8, pad = 12, radius = 8, fill = "surface-hover" }, {
                    ui.text(node.text, { wrap = true }),
                    ui.text(`{projectNames[node.scope or "global"] or node.scope or "Global"} · {node.kind or "fact"} · {os.date("!%Y-%m-%d %H:%M UTC", math.floor(node.created / 1000))}`, { color = "text-weak" }),
                    ui.row({ gap = 6, wrap = true }, {
                        ui.button({ text = "Edit", disabled = busy or not Server:CanWrite(), onPress = view:Handler(function() begin("edit", node) end) }),
                        ui.button({ text = if node.pinned then "Unpin" else "Pin", disabled = busy or not Server:CanWrite(), onPress = view:Handler(function()
                            request(server, { type = "pin", id = node.id, pinned = not node.pinned })
                        end) }),
                        ui.button({ text = "Link", disabled = busy or not Server:CanWrite(), onPress = view:Handler(function() begin("link", node) end) }),
                        ui.button({ text = "Delete", disabled = busy or not Server:CanWrite(), onPress = view:Handler(function() begin("delete", node) end) }),
                    }),
                    relationshipList,
                }))
            end
            if #visible == 0 and graphMode ~= "loading" then
                table.insert(nodes, ui.text(if #current.nodes == 0 then "No memories yet." else "No memories match the current graph filters."))
            elseif graphMode == "list" then
                local pageCount = math.ceil(#visible / pageSize)
                local shown = math.min(pageIndex, pageCount)
                local first = (shown - 1) * pageSize + 1
                local last = math.min(shown * pageSize, #visible)
                local subset: { Node } = {}
                for index = first, last do table.insert(subset, visible[index]) end
                if pageCount > 1 then
                    table.insert(nodes, ui.row({ gap = 8, align = "center", justify = "center" }, {
                        ui.button({ text = "Previous", disabled = shown == 1, onPress = view:Handler(function()
                            pageIndex = shown - 1; changed:Fire()
                        end) }),
                        ui.text(`{first}–{last} of {#visible}`, { color = "text-weak" }),
                        ui.button({ text = "Next", disabled = shown == pageCount, onPress = view:Handler(function()
                            pageIndex = shown + 1; changed:Fire()
                        end) }),
                    }))
                end
                local entries: { UiNode } = {}
                for _, node in subset do
                    table.insert(entries, ui.settingsRow({ id = `rsh-memory-item-{node.id}`, title = caption(node),
                        description = projectNames[node.scope or "global"] or node.scope or "Global" },
                        ui.button({ key = `rsh-memory-open-{node.id}`, text = "Open", onPress = view:Handler(function() choose(node.id) end) })))
                end
                table.insert(nodes, ui.settingsList({ title = "Memories" }, entries))
            end
            return ui.col({ w = "full", gap = 12 }, nodes)
        end,
    })
    search.Changed:Connect(function() pageIndex = 1; changed:Fire() end)
    changed:Connect(function() page:Refresh() end)
    ctx:AddCommand({ id = "rsh.memory", title = "RSH: Graph Memories", run = function() Layout:OpenSettings("rsh-memory-graph") end })
end

return { mount = mount }
