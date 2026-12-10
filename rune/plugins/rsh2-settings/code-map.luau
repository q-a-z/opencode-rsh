--!strict
local ui = require("@opencode/ui")
local Raster = require("./graph-raster")

type Edge = { from: string, to: string, line: number }
type Hit = { path: string, line: number, name: string }
type Map = { root: string, files: { string }, edges: { Edge }, definitions: { Hit }, references: { Hit },
    truncated: boolean, skipped: number, hitsTruncated: boolean, symbol: string }

local function basename(path: string): string
    return path:match("[^/]+$") or path
end

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Layout = ctx:GetService("Layout")
    local Workspace = ctx:GetService("Workspace")
    local Images = ctx:GetService("Images")
    local Theme = ctx:GetService("Theme")
    local scope = ctx:CreateEditor("")
    local symbol = ctx:CreateEditor("")
    local filter = ctx:CreateEditor("")
    local changed = ctx:CreateSignal()
    local session: string? = nil
    local server: string? = nil
    local request = 0
    local map: Map? = nil
    local selected: string? = nil
    local problem: string? = nil
    local busy = false
    local page = 1
    local frame = ""
    local image: ImageId? = nil
    local height, pixels = 232, 600
    local raster = Raster.new(Images, pixels, height, true)

    local function load(id: string, onServer: string, directory: string)
        request += 1
        local version = request
        busy, problem = true, nil
        changed:Fire()
        local result = Server:RequestAsync("GET", `/api/experimental/session/{Server:EncodeUri(id)}/code-map?scope={Server:EncodeUri(scope:Text())}&symbol={Server:EncodeUri(symbol:Text())}`,
            nil, { server = onServer, directory = directory })
        if request ~= version then return end
        busy = false
        if result.ok and type(result.json) == "table" then
            local data = result.json :: Map
            local keep = selected
            map, frame, page = data, "", 1
            if keep and table.find(data.files, keep) then
                selected = keep
            else
                local match = data.definitions[1] or data.references[1]
                selected = if match then match.path elseif data.edges[1] then data.edges[1].from else data.files[1]
            end
        else
            problem = result.error or `HTTP {result.status}`
        end
        changed:Fire()
    end

    filter.Changed:Connect(function() page = 1; changed:Fire() end)

    local contribution = ctx:AddPanel({
        id = "code-map",
        title = "Code Map",
        icon = "code",
        description = "Browse source files, symbols and static dependencies",
        render = function(view, props)
            local target = Servers:Current() or "local"
            if session ~= props.sessionId or server ~= target then
                session, server, map, selected, problem, busy = props.sessionId, target, nil, nil, nil, true
                task.spawn(load, props.sessionId, target, props.directory)
            end
            local scan = view:Handler(function() load(props.sessionId, target, props.directory) end)
            local controls = ui.col({ w = "full", gap = 6 }, {
                ui.field({ key = "code-map-scope", w = "full", editor = scope, label = "Folder to scan", placeholder = "Workspace subfolder (optional)", onSubmit = scan }),
                ui.row({ w = "full", gap = 6 }, {
                    ui.field({ key = "code-map-symbol", grow = 1, shrink = true, minW = 0, editor = symbol, label = "Symbol to find", placeholder = "Find exact symbol", onSubmit = scan }),
                    ui.button({ key = "code-map-scan", text = if busy then "Scanning…" else "Scan", disabled = busy, onPress = scan }),
                }),
            })
            local data, focus = map, selected
            if not data or not focus then
                return ui.col({ w = "full", pad = 12, gap = 10 }, {
                    controls,
                    ui.text(problem or (if busy then "Scanning workspace…" else "No supported source files in this folder."), { wrap = true }),
                })
            end
            local function pick(path: string)
                selected = path
                changed:Fire()
            end
            local function open(path: string, line: number?)
                Workspace:OpenFile(props.sessionId, path, { startLine = line, preview = true })
            end

            local incoming, outgoing = {}, {}
            for _, edge in data.edges do
                if edge.to == focus then table.insert(incoming, edge) end
                if edge.from == focus then table.insert(outgoing, edge) end
            end
            local graphWidth = math.max(190, props.width - 24)
            local third = math.floor(graphWidth / 3)
            local labels: { UiNode } = {}
            local ink, tint = Theme:Resolve("text-weak"), Theme:Resolve("text-base")
            local key = `{focus}:{ink}:{tint}:{Theme:Resolve("bg-weak")}`
            local draw = frame ~= key or image == nil
            if draw then raster.reset(Theme:Resolve("bg-weak")) end
            local function node(path: string, column: number, y: number, active: boolean)
                table.insert(labels, ui.box({ key = `map-node-{column}-{path}`, w = math.floor(third * .8),
                    pin = { left = math.floor((column + .1) * third), top = y - 13 } }, {
                    ui.button({ key = `map-node-button-{column}-{path}`, w = "full", text = basename(path),
                        help = path, variant = if active then "primary" else "neutral",
                        onPress = view:Handler(function() if active then open(path) else pick(path) end end) }),
                }))
            end
            local function arrow(x1: number, y1: number, x2: number, y2: number, color: string)
                if not draw then return end
                raster.stroke(x1, y1, x2, y2, color, .9, 1.3)
                local angle = math.atan2(y2 - y1, x2 - x1)
                for _, offset in { -.48, .48 } do
                    local a = angle + offset
                    raster.stroke(x2, y2, x2 - 9 * math.cos(a), y2 - 9 * math.sin(a), color, .9, 1.4)
                end
            end
            node(focus, 1, 124, true)
            local function neighbors(edges: { Edge }, before: boolean)
                local count = math.min(6, #edges)
                for index = 1, count do
                    local edge = edges[index]
                    local y = 31 + (index - .5) * 186 / count
                    if before then
                        arrow(180, y, 218, 124, ink)
                        node(edge.from, 0, y, false)
                    else
                        arrow(380, 124, 418, y, tint)
                        node(edge.to, 2, y, false)
                    end
                end
            end
            neighbors(incoming, true)
            neighbors(outgoing, false)
            if draw then image, frame = raster.present(), key end
            local diagram = ui.box({ key = "code-map-graph", w = "full", h = height }, {
                ui.surface({ key = "code-map-diagram", w = "full", h = height, image = image,
                    fit = "fill", radius = 8, label = "Directed dependency graph" }),
                ui.row({ key = "code-map-captions", pin = { left = 4, right = 4, top = 7 }, gap = 4, justify = "between" }, {
                    ui.text(`Imported by ({#incoming})`, { size = 10, color = "text-weak" }),
                    ui.text(`Imports ({#outgoing})`, { size = 10, color = "text-weak" }),
                }),
                table.unpack(labels),
            })

            local items: { UiNode } = {
                diagram,
                ui.text(focus, { wrap = true, weight = "semibold" }),
                ui.text(`{#data.files} files · {#data.edges} dependencies`
                    .. (if data.truncated then " · scan limit reached" else "")
                    .. (if data.skipped > 0 then ` · {data.skipped} files skipped` else ""), { wrap = true, color = "text-weak" }),
            }
            if problem then table.insert(items, ui.text(problem, { wrap = true, color = "text-weak" })) end
            local function addLocation(keyName: string, path: string, line: number, title: string)
                table.insert(items, ui.settingsRow({ id = keyName, title = title, description = `{path}:{line}` },
                    ui.button({ key = keyName .. "-open", text = "Open", onPress = view:Handler(function() open(path, line) end) })))
            end
            if #incoming > 0 or #outgoing > 0 then
                table.insert(items, ui.text("Import sites", { weight = "semibold" }))
                for index, edge in incoming do addLocation(`map-in-{index}`, edge.from, edge.line, "Imported by " .. basename(edge.from)) end
                for index, edge in outgoing do addLocation(`map-out-{index}`, edge.from, edge.line, "Imports " .. basename(edge.to)) end
            end
            if #data.definitions > 0 or #data.references > 0 then
                if data.hitsTruncated then table.insert(items, ui.text("Result limit reached. Narrow the scan folder.", { wrap = true })) end
                for index, hit in data.definitions do addLocation(`map-def-{index}`, hit.path, hit.line, "Definition · " .. hit.name) end
                for index, hit in data.references do addLocation(`map-ref-{index}`, hit.path, hit.line, "Candidate reference · " .. hit.name) end
            elseif data.symbol ~= "" then
                table.insert(items, ui.text("No definitions or candidate references found for " .. data.symbol, { wrap = true }))
            end
            table.insert(items, ui.field({ key = "code-map-filter", w = "full", editor = filter, label = "Filter mapped files", placeholder = "Filter mapped files" }))
            local files, substring = {}, string.lower(filter:Text())
            for _, path in data.files do
                if string.find(string.lower(path), substring, 1, true) then table.insert(files, path) end
            end
            local count = math.max(1, math.ceil(#files / 20))
            local shown = math.min(count, page)
            for index = (shown - 1) * 20 + 1, math.min(shown * 20, #files) do
                local path = files[index]
                table.insert(items, ui.settingsRow({ id = "map-file-" .. path, title = basename(path), description = path },
                    ui.row({ gap = 4 }, {
                        ui.button({ key = "map-select-" .. path, text = "Graph", disabled = focus == path, onPress = view:Handler(function() pick(path) end) }),
                        ui.button({ key = "map-open-" .. path, text = "Open", onPress = view:Handler(function() open(path) end) }),
                    })))
            end
            if count > 1 then
                table.insert(items, ui.row({ w = "full", gap = 8, align = "center" }, {
                    ui.button({ key = "map-prev", text = "Previous", disabled = shown <= 1, onPress = view:Handler(function() page = shown - 1; changed:Fire() end) }),
                    ui.text(`{shown} / {count}`),
                    ui.button({ key = "map-next", text = "Next", disabled = shown >= count, onPress = view:Handler(function() page = shown + 1; changed:Fire() end) }),
                }))
            end
            return ui.col({ w = "full", h = "full", pad = 12, gap = 8 }, {
                controls,
                ui.col({ key = "map-scroll", w = "full", grow = 1, minH = 0, shrink = true, scrollY = true, gap = 7 }, items),
            })
        end,
    })
    changed:Connect(function() contribution:Refresh() end)
    ctx:AddCommand({ id = "rsh.code-map", title = "RSH: Code Map", requiresSession = true,
        run = function() Layout:OpenPanel("code-map") end })
end

return { mount = mount }
