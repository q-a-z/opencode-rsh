--!strict
--!native
local ui = require("@opencode/ui")
local Raster = require("./graph-raster")

export type Node = { id: string, text: string, pinned: boolean, created: number, kind: string?, source: string?, scope: string? }
export type Edge = { from: string, to: string, relation: string, computed: boolean?, weight: number? }
export type Graph = { nodes: { Node }, edges: { Edge } }
type Point = { x: number, y: number }
type Hive = { id: string, title: string, members: { Node }, x: number, y: number, radius: number }
type Field = { nodes: { Node }, byId: { [string]: Node }, edges: { Edge }, degree: { [string]: number }, hives: { [string]: string }, active: { [string]: boolean }? }
type Caption = { id: string, text: string, left: number, top: number, width: number, emphasized: boolean }

local HEIGHT = 472
local INSPECTOR_WIDTH, WORKSPACE_GAP = 230, 10
local DENSE_GRAPH = 3000
local PALETTE = { "#76b4bb", "#9aa7e9", "#c5a1d9", "#80b990", "#e2af79", "#dd8f97" }
local EDGE_COLORS: { [string]: string } = {
    depends_on = "#8fb4ee", configures = "#f0c078", supersedes = "#7fd6a0",
    contradicts = "#e5484d", similar = "#768394", session = "#e8a33d",
}
local KIND_COLORS: { [string]: string } = {
    entity = "#b5d77e", fact = "#90afe0", preference = "#c9a5ef", decision = "#e9b879",
}

local function label(node: Node, limit: number): string
    local text = node.text:match("[^\r\n]+") or node.id
    local offset = utf8.offset(text, limit + 1)
    return if offset then text:sub(1, offset - 1) .. "…" else text
end

local function enrich(graph: Graph): { Edge }
    local edges = graph.edges
    local sessions: { [string]: { Node } } = {}
    local sessionEdges: { [string]: boolean } = {}
    for _, edge in edges do
        if edge.relation == "session" then
            sessionEdges[edge.from .. "\0" .. edge.to] = true
            sessionEdges[edge.to .. "\0" .. edge.from] = true
        end
    end
    for _, node in graph.nodes do
        if node.source and node.kind ~= "entity" then
            local key = (node.scope or "global") .. "\0" .. node.source
            local group = sessions[key] or {}
            table.insert(group, node)
            sessions[key] = group
        end
    end
    for _, group in sessions do
        table.sort(group, function(a, b) return if a.created == b.created then a.id < b.id else a.created < b.created end)
        for index = 2, #group do
            local a, b = group[index - 1], group[index]
            if not sessionEdges[a.id .. "\0" .. b.id] then
                if edges == graph.edges then edges = table.clone(edges) end
                table.insert(edges, { from = a.id, to = b.id, relation = "session", computed = true })
            end
        end
    end
    return edges
end

local function field(graph: Graph, allNodes: { [string]: Node }, edges: { Edge }, time: number?, relations: { [string]: boolean }, focus: string?, depth: number): Field
    local present: { [string]: Node } = allNodes
    local adjacent: { [string]: { string } } = {}
    local links: { Edge } = {}
    local nodes: { Node } = graph.nodes
    if time then
        present, nodes = {}, {}
        for _, node in graph.nodes do
            if node.kind == "entity" or node.created <= time then
                present[node.id] = node
                table.insert(nodes, node)
            end
        end
    end
    local relationFilter = next(relations) ~= nil
    for _, edge in edges do
        if present[edge.from] and present[edge.to] then
            if not relationFilter or relations[edge.relation] then table.insert(links, edge) end
            if focus then
                local from, to = adjacent[edge.from] or {}, adjacent[edge.to] or {}
                table.insert(from, edge.to)
                table.insert(to, edge.from)
                adjacent[edge.from], adjacent[edge.to] = from, to
            end
        end
    end
    local active: { [string]: boolean }? = nil
    if focus then
        local keep: { [string]: boolean } = { [focus] = present[focus] ~= nil }
        local queue, first, last = { focus }, 1, 1
        local hops = 0
        while first <= last and (depth == 0 or hops < depth) do
            local endOfLevel = last
            for index = first, endOfLevel do
                for _, other in adjacent[queue[index]] or {} do
                    if not keep[other] then
                        keep[other] = true
                        last += 1
                        queue[last] = other
                    end
                end
            end
            first, hops = endOfLevel + 1, hops + 1
        end
        active = keep
    end
    local degree: { [string]: number } = {}
    local hives: { [string]: string } = {}
    local weights: { [string]: number } = {}
    local votes: { [string]: { [string]: number } } = {}
    for _, edge in links do
        degree[edge.from] = (degree[edge.from] or 0) + 1
        degree[edge.to] = (degree[edge.to] or 0) + 1
        local a, b = present[edge.from], present[edge.to]
        if (a.kind == "entity") ~= (b.kind == "entity") then
            local item, entity = if a.kind == "entity" then b.id else a.id, if a.kind == "entity" then a.id else b.id
            local weight = edge.weight or 1
            local first = hives[item]
            if not first or first == entity then
                hives[item], weights[item] = entity, (weights[item] or 0) + weight
            else
                local alternatives = votes[item]
                if not alternatives then alternatives = {}; votes[item] = alternatives end
                alternatives[entity] = (alternatives[entity] or 0) + weight
            end
        end
    end
    for _, node in nodes do
        if node.kind == "entity" then
            hives[node.id] = node.id
        else
            local high = weights[node.id] or 0
            local id = if high > 0 then hives[node.id] else ""
            local alternatives = votes[node.id]
            if alternatives then
                for entity, count in alternatives do
                    if count > high or (count == high and entity < id) then id, high = entity, count end
                end
            end
            hives[node.id] = id
        end
    end
    return { nodes = nodes, byId = present, edges = links, degree = degree, hives = hives, active = active }
end

local function hiveLayout(data: Field, width: number, height: number): ({ [string]: Point }, { Hive })
    local groups: { [string]: Hive } = {}
    local hives: { Hive } = {}
    for _, node in data.nodes do
        local key = data.hives[node.id]
        local group = groups[key]
        if not group then
            group = { id = key, title = "Unassigned", members = {}, x = 0, y = 0, radius = 0 }
            groups[key] = group
            table.insert(hives, group)
        end
        if node.id == key then group.title = label(node, 28) end
        table.insert(group.members, node)
    end
    table.sort(hives, function(a, b)
        return if #a.members == #b.members then a.title < b.title else #a.members > #b.members
    end)
    local columns = math.max(1, math.ceil(math.sqrt(#hives * width / height)))
    local cellWidth, cellHeight = width / columns, height / math.max(1, math.ceil(#hives / columns))
    local points: { [string]: Point } = {}
    for index, hive in hives do
        hive.x = ((index - 1) % columns + 0.5) * cellWidth
        hive.y = (math.floor((index - 1) / columns) + 0.5) * cellHeight
        hive.radius = math.min(cellWidth, cellHeight) * 0.42
        local maximum = math.max(1, math.sqrt(#hive.members))
        local count = 0
        for _, node in hive.members do
            local r = if node.id == hive.id then 0 else (0.39 + 0.46 * math.sqrt(count + 0.5) / maximum) * hive.radius
            local angle = count * 2.39996323
            points[node.id] = { x = hive.x + r * math.cos(angle), y = hive.y + r * math.sin(angle) }
            if node.id ~= hive.id then count += 1 end
        end
    end
    return points, hives
end

local function layout(data: Field, width: number, height: number): { [string]: Point }
    local points: { [string]: Point } = {}
    local golden = 2.39996323
    local count = #data.nodes
    for index = 1, count do
        local node = data.nodes[index]
        local r = math.sqrt((index - 1) / math.max(1, count - 1)) * 0.43
        points[node.id] = {
            x = width / 2 + math.cos(index * golden) * r * width,
            y = height / 2 + math.sin(index * golden) * r * height,
        }
    end
    if count > DENSE_GRAPH then
        -- The expanded golden-angle layout already separates nearby points. One bounded
        -- attraction step biases connected nodes toward one another in linear time.
        for _, edge in data.edges do
            local a, b = points[edge.from], points[edge.to]
            local dx, dy = math.clamp((b.x - a.x) * .001, -1, 1), math.clamp((b.y - a.y) * .001, -1, 1)
            a.x, a.y = a.x + dx, a.y + dy
            b.x, b.y = b.x - dx, b.y - dy
        end
        return points
    end
    -- Local grid repulsion and edge springs. Recompute only when the visible topology changes.
    local cell = if count > 300 then 16 else 34
    local columns = math.ceil(width / cell) + 2
    for _ = 1, (if count > 300 then 12 else 30) do
        local grid: { [number]: { x: number, y: number, count: number } } = {}
        local delta: { [string]: Point } = {}
        for _, p in points do
            local key = math.floor(p.y / cell) * columns + math.floor(p.x / cell)
            local block = grid[key]
            if block then block.x += p.x; block.y += p.y; block.count += 1
            else grid[key] = { x = p.x, y = p.y, count = 1 } end
        end
        for id, p in points do
            local x, y = math.floor(p.x / cell), math.floor(p.y / cell)
            local vx, vy = (width / 2 - p.x) * 0.004, (height / 2 - p.y) * 0.004
            for dy = -1, 1 do
                for dx = -1, 1 do
                    local block = grid[(y + dy) * columns + x + dx]
                    if block then
                        local selfCount = if dx == 0 and dy == 0 then 1 else 0
                        local n = block.count - selfCount
                        if n == 0 then continue end
                        local sx, sy = p.x - (block.x - p.x * selfCount) / n, p.y - (block.y - p.y * selfCount) / n
                        local distance = math.sqrt(sx * sx + sy * sy)
                        if distance > 0 and distance < 2 * cell then
                            local push = (2 * cell - distance) * 0.12
                            vx += sx / distance * push
                            vy += sy / distance * push
                        end
                    end
                end
            end
            delta[id] = { x = vx, y = vy }
        end
        for _, edge in data.edges do
            local a, b = points[edge.from], points[edge.to]
            if a and b then
                local x, y = b.x - a.x, b.y - a.y
                local r = math.sqrt(x * x + y * y)
                if r > 1 then
                    local factor = (r - cell * 1.8) * 0.028 / r
                    delta[edge.from].x += x * factor
                    delta[edge.from].y += y * factor
                    delta[edge.to].x -= x * factor
                    delta[edge.to].y -= y * factor
                end
            end
        end
        for id, velocity in delta do
            local p = points[id]
            p.x = math.clamp(p.x + math.clamp(velocity.x, -6, 6), 15, width - 15)
            p.y = math.clamp(p.y + math.clamp(velocity.y, -6, 6), 15, height - 15)
        end
    end
    return points
end

local function mount(ctx: WindowContext, refresh: () -> (), choose: (string) -> ())
    local Images = ctx:GetService("Images")
    local Layout = ctx:GetService("Layout")
    local Theme = ctx:GetService("Theme")
    local graph: Graph? = nil
    local pendingGraph: Graph? = nil
    local edges: { Edge } = {}
    local times: { number } = {}
    local kinds: { string } = {}
    local timeIndex: number? = nil
    local focus: string? = nil
    local depth = 2
    local relations: { [string]: boolean } = {}
    local layoutMode = "force"
    local sortMode = "links"
    local mode = "graph"
    local points: { [string]: Point } = {}
    local hives: { Hive } = {}
    local data: Field? = nil
    local spread = 1
    local positionedGraph: Graph? = nil
    local positionedLayout = ""
    local positionedWidth = 0
    local byId: { [string]: Node } = {}
    local sorted: { Node } = {}
    local focusedEdges: { Edge } = {}
    local sortKey = ""
    local drawOrder: { Node } = {}
    local sceneVersion = 0
    local preservePositions = false
    local zoom, panX, panY = 1, 0, 0
    local dragVersion = 0
    local width = 478
    local graphRaster = Raster.new(Images, width, HEIGHT, true)
    local graphImage: ImageId? = nil
    local graphFrameKey = ""
    local drag: { id: string?, x: number, y: number, moved: boolean }? = nil
    local timelineGesture: { index: number }? = nil
    local wheelSettle: thread? = nil
    local lastHit = ""
    local lastAt = 0

    local function fit()
        zoom, panX, panY = 1, 0, 0
    end

    local function invalidate()
        data = nil
        refresh()
    end

    local function reset()
        focus, timeIndex, timelineGesture = nil, nil, nil
        if wheelSettle then task.cancel(wheelSettle); wheelSettle = nil end
        graph, positionedGraph, pendingGraph = nil, nil, nil
        edges, points, hives = {}, {}, {}
        sorted, focusedEdges, byId, drawOrder = {}, {}, {}, {}
        table.clear(relations)
        fit()
        data = nil
    end

    local function load(nextGraph: Graph, allNodes: { [string]: Node })
        if graph == nextGraph then return end
        local first = graph == nil
        graph = nextGraph
        edges = enrich(nextGraph)
        local dates: { [number]: boolean }, relationsSeen: { [string]: boolean } = {}, {}
        local cutoff = if timeIndex then times[timeIndex] else nil
        times, kinds = {}, {}
        for _, node in nextGraph.nodes do
            if node.kind ~= "entity" and not dates[node.created] then
                table.insert(times, node.created)
                dates[node.created] = true
            end
        end
        for _, edge in edges do
            if not relationsSeen[edge.relation] then
                table.insert(kinds, edge.relation)
                relationsSeen[edge.relation] = true
            end
        end
        for relation in relations do if not relationsSeen[relation] then relations[relation] = nil end end
        table.sort(times)
        table.sort(kinds)
        timeIndex = nil
        if cutoff then
            for index, timestamp in times do
                if timestamp > cutoff then timeIndex = math.max(1, index - 1); break end
            end
        end
        if focus and not allNodes[focus] then focus = nil end
        if first then fit() end
        data = nil
    end

    local function visible(current: Graph, allNodes: { [string]: Node }): Field
        load(current, allNodes)
        if not data then
            local filtered = field(current, allNodes, edges, if timeIndex then times[timeIndex] else nil, relations, focus, depth)
            local dense = #current.nodes > DENSE_GRAPH
            local reposition = if dense then positionedGraph ~= current or positionedLayout ~= layoutMode or positionedWidth ~= width
                else not preservePositions or next(points) == nil
            if reposition then
                local full = if dense and (timeIndex or next(relations) ~= nil) then field(current, allNodes, edges, nil, {}, nil, 0) else filtered
                spread = if dense then math.sqrt(#current.nodes / 600) else 1
                if layoutMode == "hives" then points, hives = hiveLayout(full, width * spread, HEIGHT * spread)
                else points, hives = layout(full, width * spread, HEIGHT * spread), {} end
                positionedGraph, positionedLayout, positionedWidth = current, layoutMode, width
            end
            preservePositions = false
            data = filtered
            sceneVersion += 1
            byId = filtered.byId
            drawOrder = if dense then filtered.nodes else table.clone(filtered.nodes)
            if not dense then
                table.sort(drawOrder, function(a, b)
                    if (a.kind == "entity") ~= (b.kind == "entity") then return a.kind == "entity" end
                    local aa, bb = filtered.degree[a.id] or 0, filtered.degree[b.id] or 0
                    return if aa == bb then a.id < b.id else aa > bb
                end)
            end
        end
        return data :: Field
    end

    local function transform(p: Point): (number, number)
        return width / 2 + (p.x / spread - width / 2) * zoom + panX, HEIGHT / 2 + (p.y / spread - HEIGHT / 2) * zoom + panY
    end

    local function moveZoom(ratio: number, x: number, y: number)
        local nextZoom = math.clamp(zoom * ratio, 0.25, 6 * spread)
        local by = nextZoom / zoom
        panX = x - width / 2 - (x - width / 2 - panX) * by
        panY = y - HEIGHT / 2 - (y - HEIGHT / 2 - panY) * by
        zoom = nextZoom
        refresh()
    end

    local function radius(item: Node, degree: number): number
        local base = if item.kind == "entity" then 9 else 5
        return math.clamp((base + math.min(degree, 10) * 0.48) * math.sqrt(zoom), 2, 19)
    end

    local function render(view: View, current: Graph, selected: string?, bodyWidth: number?, allNodes: { [string]: Node }): (UiNode, { Node }, { Edge }, string)
        local available = bodyWidth or (if Layout:Narrow() then 320 else 718)
        local stacked = available < 600
        local canvasWidth = if stacked then available else available - INSPECTOR_WIDTH - WORKSPACE_GAP
        local rasterWidth = math.clamp(math.floor(canvasWidth), 30, 8192)
        if rasterWidth ~= width then
            width = rasterWidth
            graphRaster = Raster.new(Images, width, HEIGHT, true, graphImage)
            graphFrameKey = ""
            data, preservePositions, drag = nil, false, nil
        end
        if pendingGraph and pendingGraph ~= current then pendingGraph = nil end
        if #current.nodes > DENSE_GRAPH and graph ~= current then
            if pendingGraph ~= current then
                pendingGraph = current
                task.defer(function()
                    if pendingGraph ~= current then return end
                    load(current, allNodes)
                    task.wait()
                    if pendingGraph ~= current then return end
                    visible(current, allNodes)
                    pendingGraph = nil
                    refresh()
                end)
            end
        end
        if pendingGraph == current then
            return ui.text("Preparing graph…", { color = "text-weak" }), {}, {}, "loading"
        end
        local scene = visible(current, allNodes)
        local dark = Theme:IsDark()
        local accent = if dark then "#b6d685" else "#476829"
        local chipFill = if dark then "#283225" else "#eaf1e0"
        local active = scene.active
        local nextSortKey = `{sceneVersion}:{sortMode}`
        if sortKey ~= nextSortKey then
            sortKey = nextSortKey
            sorted, focusedEdges = {}, if active then {} else scene.edges
            for _, item in scene.nodes do
                if not active or active[item.id] then table.insert(sorted, item) end
            end
            if active then
                for _, edge in scene.edges do
                    if active[edge.from] and active[edge.to] then table.insert(focusedEdges, edge) end
                end
            end
            -- Sort precomputed keys so a large graph does not call a Lua comparator per pair.
            local keys: { string } = table.create(#sorted)
            for index, item in sorted do
                local prefix = ""
                if sortMode == "links" then
                    prefix = string.format("%012d", 2 * #scene.edges - (scene.degree[item.id] or 0))
                elseif sortMode == "hives" then
                    prefix = scene.hives[item.id]
                elseif sortMode == "kind" then
                    prefix = item.kind or "fact"
                elseif sortMode == "pinned" then
                    prefix = if item.pinned then "0" else "1"
                end
                local key = prefix .. "\0" .. label(item, 150):lower() .. "\0" .. item.id
                keys[index] = key
            end
            table.sort(keys)
            for index, key in keys do
                local separator = string.find(key, "\0", 1, true) :: number
                local idStart = string.find(key, "\0", separator + 1, true) :: number
                sorted[index] = byId[string.sub(key, idStart + 1)]
            end
        end
        local detailScale = zoom / spread
        local overview = spread > 1 and detailScale < 0.75

        local function setFocus(id: string?)
            focus, preservePositions = id, true
            invalidate()
        end

        local function pick(x: number, y: number): string?
            local found: string? = nil
            local best = math.huge
            for _, item in scene.nodes do
                local point = points[item.id]
                if point and (not active or active[item.id]) then
                    local px, py = transform(point)
                    local square = (x - px) ^ 2 + (y - py) ^ 2
                    local r = if overview then 6 else math.max(9, radius(item, scene.degree[item.id] or 0))
                    if square < best and square <= r ^ 2 then found, best = item.id, square end
                end
            end
            return found
        end

        local function button(key: string, text: string, active: boolean, action: () -> ()): UiNode
            return ui.row({ key = key, h = 25, px = 9, radius = 6, align = "center", justify = "center",
                role = "button", label = text, selected = active, cursor = "pointer",
                fill = if active then chipFill else "surface-1", border = if active then accent else "border-base",
                borderWidth = if active then 1 else 0.5, onPress = view:Handler(action) }, {
                ui.text(text, { size = 12, weight = if active then "semibold" else "regular",
                    color = if active then accent else "text-base" }),
            })
        end

        local function select(key: string, name: string, value: string, options: { ui.UiSelectOption }, apply: (string) -> ()): UiNode
            return ui.select({ key = key, label = name, value = value, options = options,
                onChange = view:Handler(function(event: any) if type(event.value) == "string" then apply(event.value) end end) })
        end

        local controls = ui.row({ gap = 7, wrap = true }, {
            button("memory-view-list", "List", mode == "list", function() mode = "list"; refresh() end),
            button("memory-view-graph", "Graph", mode == "graph", function() mode = "graph"; refresh() end),
            if mode == "graph" then button("memory-layout-force", "Force", layoutMode == "force",
                function() layoutMode = "force"; fit(); invalidate() end) else nil,
            if mode == "graph" then button("memory-layout-hives", "Hives", layoutMode == "hives",
                function() layoutMode = "hives"; fit(); invalidate() end) else nil,
        })
        local sort = select("memory-sort", "Sort memories", sortMode, {
            { value = "links", label = "By links" }, { value = "hives", label = "By hive" },
            { value = "kind", label = "By kind" }, { value = "name", label = "By name" },
            { value = "pinned", label = "Pinned first" },
        }, function(value)
            sortMode = value
            if value == "hives" then layoutMode = "hives"; fit(); invalidate() else refresh() end
        end)
        local relationRow: { UiNode } = { ui.text("Edges", { color = "text-weak" }) }
        for _, relation in kinds do
            table.insert(relationRow, button("memory-relation-" .. relation, relation,
                relations[relation] == true,
                function()
                    relations[relation] = if relations[relation] then nil else true
                    invalidate()
                end))
        end
        table.insert(relationRow, button("memory-clear-relations", "All", next(relations) == nil,
            function() table.clear(relations); invalidate() end))
        local focusControls = ui.row({ gap = 7, wrap = true }, {
            if selected and selected ~= focus then button("memory-focus", "Isolate links", false, function() setFocus(selected) end) else nil,
            if focus then select("memory-focus-depth", "Relationship depth", tostring(depth), {
                { value = "1", label = "1 hop" }, { value = "2", label = "2 hops" },
                { value = "3", label = "3 hops" }, { value = "0", label = "All reachable" },
            }, function(value) depth, preservePositions = tonumber(value) or 2, true; invalidate() end) else nil,
            if focus then button("memory-clear-focus", "Clear isolation", true, function() setFocus(nil) end) else nil,
        })

        local timelineControl: UiNode? = nil
        if #times > 1 then
            local sliderWidth, sliderHeight = 174, 24
            local idx = if timelineGesture then timelineGesture.index else timeIndex or #times
            local startTime, duration = times[1], times[#times] - times[1]
            local position = 12 + (sliderWidth - 24) * (times[idx] - startTime) / duration
            local function changeTime(index: number)
                local safe = math.clamp(index, 1, #times)
                local nextIndex = if safe == #times then nil else safe
                if nextIndex ~= timeIndex then timeIndex, preservePositions = nextIndex, true; invalidate() end
            end
            local function indexAt(event: SurfacePointerEvent): number
                local positionOnTrack = math.clamp((event.nx * sliderWidth - 12) / (sliderWidth - 24), 0, 1)
                local threshold = startTime + positionOnTrack * duration
                local first, last = 1, #times
                while first < last do
                    local mid = math.ceil((first + last) / 2)
                    if times[mid] <= threshold then first = mid else last = mid - 1 end
                end
                return first
            end
            local function scrub(event: SurfacePointerEvent)
                local index = indexAt(event)
                if spread > 1 and mode == "graph" then
                    if timelineGesture and timelineGesture.index == index then return end
                    timelineGesture = { index = index }
                    refresh()
                else
                    changeTime(index)
                end
            end
            timelineControl = ui.row({ gap = 8, wrap = true, align = "center" }, {
                ui.text("Timeline", { size = 11, weight = "semibold", color = "text-muted" }),
                ui.box({ key = "memory-timeline-track", w = sliderWidth, h = sliderHeight }, {
                    ui.box({ pin = { left = 12, top = 11 }, w = sliderWidth - 24, h = 2, radius = 1, fill = "border-base" }),
                    ui.box({ pin = { left = 12, top = 11 }, w = math.max(0, position - 12), h = 2, radius = 1, fill = accent }),
                    ui.box({ pin = { left = position - 5, top = 7 }, w = 10, h = 10, radius = 5, fill = accent }),
                    ui.surface({ key = "memory-timeline", w = sliderWidth, h = sliderHeight,
                        fit = "fill", label = "Memory timeline", focusable = true,
                        onPointerDown = view:Handler(scrub),
                        onPointerMove = view:Handler(function(event: SurfacePointerEvent) if event.buttons == 1 then scrub(event) end end),
                        onPointerUp = view:Handler(function(event: SurfacePointerEvent)
                            if not timelineGesture then return end
                            timelineGesture = nil
                            changeTime(indexAt(event))
                            refresh()
                        end),
                        onKeyDown = view:Handler(function(event: SurfaceKeyEvent)
                            if event.key == "ArrowLeft" then changeTime(idx - 1) end
                            if event.key == "ArrowRight" then changeTime(idx + 1) end
                        end) }),
                }),
                ui.text(if idx < #times then (os.date("!%Y-%m-%d %H:%M UTC", math.floor(times[idx] / 1000)) :: string) else "All dates"),
                if timeIndex then button("memory-timeline-reset", "All dates", false, function() changeTime(#times) end) else nil,
            })
        end

        local canvas: UiNode? = nil
        if mode == "graph" and #scene.nodes > 0 then
            local captions: { Caption } = {}
            local occupied: { { x: number, y: number, w: number } } = {}
            local function captionAt(id: string, text: string, x: number, y: number, active: boolean): boolean
                local width = math.clamp((utf8.len(text) or #text) * 6.7 + 15, 35, 136)
                local left = math.clamp(x * canvasWidth / rasterWidth, 6, math.max(6, canvasWidth - width - 6))
                if y < 4 or y > HEIGHT - 18 then return false end
                for _, other in occupied do
                    if math.abs(other.y - y) < 17 and left < other.x + other.w + 3 and left + width + 3 > other.x then
                        return false
                    end
                end
                table.insert(occupied, { x = left, y = y, w = width })
                table.insert(captions, { id = id, text = text, left = left, top = y, width = width, emphasized = active })
                return true
            end
            local previewIndex = if timelineGesture then timelineGesture.index else nil
            local preview = spread > 1 and (previewIndex ~= nil or wheelSettle ~= nil or (drag ~= nil and drag.moved))
            local frameKey = `{sceneVersion}:{zoom}:{panX}:{panY}:{selected or ""}:{dark}:{layoutMode}:{dragVersion}:{preview}:{previewIndex or ""}`
            local draw = frameKey ~= graphFrameKey or graphImage == nil
            if draw then graphRaster.reset(Theme:Resolve("bg-weak")) end
            if preview then
                if draw then
                    local cutoff = if previewIndex then times[previewIndex] else nil
                    local previewEdges = if previewIndex then edges else scene.edges
                    local stride = math.max(1, math.ceil(#previewEdges / 160))
                    local relationFilter = next(relations) ~= nil
                    for index = 1, #previewEdges, stride do
                        local edge = previewEdges[index]
                        local a, b = points[edge.from], points[edge.to]
                        if not a or not b or (relationFilter and not relations[edge.relation]) then continue end
                        if cutoff then
                            local from, to = allNodes[edge.from], allNodes[edge.to]
                            if not from or not to or (from.kind ~= "entity" and from.created > cutoff)
                                or (to.kind ~= "entity" and to.created > cutoff) then continue end
                        end
                        local ax, ay = transform(a)
                        local bx, by = transform(b)
                        local dim = active ~= nil and (not active[edge.from] or not active[edge.to])
                        graphRaster.thinStroke(ax, ay, bx, by, EDGE_COLORS[edge.relation] or "#8193ad", if dim then .06 else .23)
                    end
                    local ox = (1 - zoom) * width / 2 + panX
                    local oy = (1 - zoom) * HEIGHT / 2 + panY
                    graphRaster.previewPoints(if previewIndex then current.nodes else drawOrder, points,
                        active, cutoff, detailScale, ox, oy, KIND_COLORS)
                    local item = if selected then allNodes[selected] else nil
                    local point = if item then points[item.id] else nil
                    if item and point and (not active or active[item.id])
                        and (not cutoff or item.kind == "entity" or item.created <= cutoff) then
                        local x, y = transform(point)
                        graphRaster.circle(x, y, 4, accent, 1)
                    end
                end
            else
                for index, hive in hives do
                    local x, y = transform(hive)
                    local color = PALETTE[(index - 1) % #PALETTE + 1]
                    local r = hive.radius * detailScale
                    local emphasized = not active
                    if active then
                        for _, node in hive.members do if active[node.id] then emphasized = true; break end end
                    end
                    if draw then graphRaster.circle(x, y, r, color, if emphasized then .065 else .025,
                        color, if emphasized then .38 else .12, 1) end
                    if emphasized and r > 20 then
                        captionAt("hive-" .. hive.id, hive.title, x - 40, y - r - 16, false)
                    end
                end
                if draw then
                    local edgeStride = math.max(1, math.ceil(#scene.edges / 320))
                    local activeStride = math.max(1, math.ceil(#focusedEdges / 320))
                    local activeIndex = 0
                    for index, edge in scene.edges do
                        local a, b = points[edge.from], points[edge.to]
                        local dim = active ~= nil and (not active[edge.from] or not active[edge.to])
                        local hot = not dim and (selected == edge.from or selected == edge.to)
                        if active and not dim then activeIndex += 1 end
                        local sampled = if active and not dim then activeIndex % activeStride == 0 else index % edgeStride == 0
                        if overview and not hot and not sampled then continue end
                        if a and b and (layoutMode ~= "hives" or scene.hives[edge.from] == scene.hives[edge.to] or hot or dim) then
                            local ax, ay = transform(a)
                            local bx, by = transform(b)
                            if math.max(ax, bx) < 0 or math.min(ax, bx) > width
                                or math.max(ay, by) < 0 or math.min(ay, by) > HEIGHT then continue end
                            local bothVisible = ax >= 0 and ax <= width and ay >= 0 and ay <= HEIGHT
                                and bx >= 0 and bx <= width and by >= 0 and by <= HEIGHT
                            if spread > 1 and not bothVisible and not hot and not sampled then continue end
                            local color = EDGE_COLORS[edge.relation] or "#8193ad"
                            local opacity = if dim then 0.05 elseif hot then 0.95 elseif active then (if edge.computed then 0.4 else 0.74) elseif selected then 0.26 elseif edge.computed then 0.34 else 0.58
                            if spread > 1 then
                                graphRaster.thinStroke(ax, ay, bx, by, color, if overview and not hot then opacity * .45 else opacity)
                                if not hot then continue end
                            end
                            if spread == 1 then graphRaster.stroke(ax, ay, bx, by, color, opacity, if hot then 2 else 1.05) end
                            local dx, dy = bx - ax, by - ay
                            local distance = math.sqrt(dx * dx + dy * dy)
                            local r = radius(byId[edge.to], scene.degree[edge.to] or 0)
                            if (not overview or hot) and not edge.computed and distance > r * 2 + 12 then
                                local ux, uy = dx / distance, dy / distance
                                local x, y = bx - ux * (r + 2), by - uy * (r + 2)
                                local baseX, baseY = x - ux * 7, y - uy * 7
                                graphRaster.stroke(x, y, baseX - uy * 3, baseY + ux * 3, color, opacity, 1.15)
                                graphRaster.stroke(x, y, baseX + uy * 3, baseY - ux * 3, color, opacity, 1.15)
                            end
                        end
                    end
                end
                local labelCount = 0
                local function drawNode(item: Node, hot: boolean)
                    local p = points[item.id]
                    if p then
                        local x, y = transform(p)
                        local r = if not hot and spread > 1 then
                            math.clamp(radius(item, scene.degree[item.id] or 0) * math.min(1, detailScale), 1, 10)
                            else radius(item, scene.degree[item.id] or 0)
                        if x + r >= 0 and x - r <= width and y + r >= 0 and y - r <= HEIGHT then
                            local dim = active ~= nil and not active[item.id]
                            local color = KIND_COLORS[item.kind or "fact"] or KIND_COLORS.fact
                            local entity = item.kind == "entity"
                            local stroke = if hot then accent elseif item.pinned then "#eac078" else color
                            if draw then
                                if not dim and (hot or (entity and not overview)) then
                                    graphRaster.circle(x, y, r + 4, stroke, .09, stroke, .48, 1)
                                end
                                local opacity = if dim then .12 elseif entity or hot then 1 else .78
                                if (overview or r <= 1.5) and not hot and not item.pinned then
                                    graphRaster.point(x, y, color, opacity)
                                else
                                    graphRaster.circle(x, y, r, color, opacity, stroke,
                                        if dim then .12 else 1, if hot or item.pinned then 1.5 else .55)
                                end
                            end
                            if not dim and not hot and (labelCount < 22 and ((entity and layoutMode ~= "hives")
                                or (not overview and (zoom > 1.15 or #sorted <= 22)))) then
                                if captionAt(item.id, label(item, 25), x + r + 5, y - 8, hot) then labelCount += 1 end
                            end
                        end
                    end
                end
                local selectedNode = if selected and (not active or active[selected]) then byId[selected] else nil
                local selectedPoint = if selectedNode then points[selectedNode.id] else nil
                if selectedNode and selectedPoint then
                    local x, y = transform(selectedPoint)
                    local r = radius(selectedNode, scene.degree[selectedNode.id] or 0)
                    if x + r >= 0 and x - r <= width then
                        captionAt(selectedNode.id, label(selectedNode, 25), x + r + 5, y - 8, true)
                    end
                end
                for _, item in drawOrder do
                    if item ~= selectedNode then drawNode(item, false) end
                end
                if selectedNode then drawNode(selectedNode, true) end
            end
            if draw then graphImage, graphFrameKey = graphRaster.present(), frameKey end
            local textNodes: { UiNode } = {}
            for _, caption in captions do
                table.insert(textNodes, ui.box({ key = "memory-graph-label-" .. caption.id,
                    pin = { left = caption.left, top = caption.top }, maxW = caption.width, px = 5, py = 1,
                    radius = 4, fill = if caption.emphasized then "surface-3" else "bg-base" }, {
                    ui.text(caption.text, { size = 11, truncate = true, noWrap = true,
                        color = if caption.emphasized then "text-base" else "text-muted" }),
                }))
            end
            local surface = ui.surface({
                key = "memory-graph-canvas", w = canvasWidth, h = HEIGHT, image = graphImage,
                fit = "fill", radius = 12, label = "Memory graph", focusable = true,
                cursor = if drag then "grabbing" else "grab",
                onPointerDown = view:Handler(function(event: SurfacePointerEvent)
                    if event.button ~= "left" then return end
                    local x, y = event.nx * width, event.ny * HEIGHT
                    local id = pick(x, y)
                    local key, at = id or "", os.clock()
                    if key == lastHit and lastAt > 0 and at - lastAt < 0.4 then
                        drag, lastAt = nil, 0
                        setFocus(id)
                        return
                    end
                    lastAt, lastHit = at, key
                    drag = { id = id, x = x, y = y, moved = false }
                    if id then choose(id) end
                end),
                onPointerMove = view:Handler(function(event: SurfacePointerEvent)
                    local gesture = drag
                    if not gesture then return end
                    if event.buttons ~= 1 then return end
                    local x, y = event.nx * width, event.ny * HEIGHT
                    local dx, dy = x - gesture.x, y - gesture.y
                    if not gesture.moved and math.abs(dx) + math.abs(dy) < 3 then return end
                    gesture.x, gesture.y, gesture.moved = x, y, true
                    if gesture.id and points[gesture.id] then
                        local point = points[gesture.id]
                        point.x += dx / detailScale
                        point.y += dy / detailScale
                        dragVersion += 1
                    else
                        panX += dx
                        panY += dy
                    end
                    refresh()
                end),
                onPointerUp = view:Handler(function()
                    drag = nil
                    refresh()
                end),
                onScroll = view:Handler(function(event: SurfaceScrollEvent)
                    if spread > 1 then
                        if wheelSettle then task.cancel(wheelSettle) end
                        wheelSettle = task.delay(.10, function()
                            wheelSettle = nil
                            refresh()
                        end)
                    end
                    moveZoom(math.exp(-math.clamp(event.dy, -300, 300) / 300), event.nx * width, event.ny * HEIGHT)
                end),
                onKeyDown = view:Handler(function(event: SurfaceKeyEvent)
                    if event.key == "Escape" then setFocus(nil) end
                    if event.key == "+" or event.key == "=" then moveZoom(1.25, width / 2, HEIGHT / 2) end
                    if event.key == "-" then moveZoom(0.8, width / 2, HEIGHT / 2) end
                end),
            })
            table.insert(textNodes, 1, surface)

            canvas = ui.box({ key = "memory-native-canvas", w = canvasWidth, h = HEIGHT, clip = true, radius = 12, fill = "bg-weak", border = "border-base", borderWidth = 1 }, textNodes)
        end
        local count = ui.text(`{#sorted} nodes · {#focusedEdges} links`, { color = "text-weak" })
        local workspace: UiNode? = nil
        if mode == "graph" then
            local sidebar: { UiNode } = {
                ui.row({ align = "center", gap = 6 }, {
                    ui.text("Nodes", { weight = "semibold", size = 13, grow = 1 }),
                    ui.text(if active then `{#sorted} / {#scene.nodes}` else tostring(#scene.nodes), { size = 11, color = "text-weak" }),
                }),
                ui.row({ gap = 5, wrap = true }, {
                    button("memory-graph-zoom-in", "+", false, function() moveZoom(1.25, width / 2, HEIGHT / 2) end),
                    button("memory-graph-zoom-out", "−", false, function() moveZoom(0.8, width / 2, HEIGHT / 2) end),
                    button("memory-graph-fit", "Fit", false, function() fit(); refresh() end),
                }),
                timelineControl, focusControls, sort,
            }
            table.insert(sidebar, ui.virtualList({ key = "memory-node-inspector", w = "full", grow = 1, shrink = true, minH = 0,
                count = #sorted, estimatedRowHeight = 24, version = `{sceneVersion}:{sortMode}:{selected or ""}`,
                rowKey = function(index) return sorted[index].id end,
                renderRow = function(index)
                    local item = sorted[index]
                    local id = item.id
                    return ui.row({ key = "memory-node-row-" .. id, w = "full", gap = 7, align = "center",
                        onPress = view:Handler(function()
                            local point = points[id]
                            if spread > 1 and point then
                                zoom = math.max(zoom, spread)
                                panX = (width / 2 - point.x / spread) * zoom
                                panY = (HEIGHT / 2 - point.y / spread) * zoom
                            end
                            choose(id)
                        end), role = "button", label = label(item, 70),
                        fill = if selected == id then "surface-selected" else nil, py = 5, px = 5 }, {
                        ui.box({ w = 7, h = 7, radius = 3.5, fill = KIND_COLORS[item.kind or "fact"] or KIND_COLORS.fact }),
                        ui.text(label(item, 45), { size = 12, grow = 1, minW = 0, noWrap = true, truncate = true }),
                        ui.text(tostring(scene.degree[id] or 0), { size = 11, color = "text-weak" }),
                    })
                end,
            }))
            local instrument = ui.col({ key = "memory-graph-inspector", w = if stacked then canvasWidth else INSPECTOR_WIDTH,
                h = HEIGHT, gap = 8, pad = 12, clip = true, radius = 12, fill = "surface-1", border = "border-base", borderWidth = 1 }, sidebar)
            workspace = if stacked then ui.col({ w = "full", gap = 8 }, { canvas, instrument })
                else ui.row({ w = "full", gap = WORKSPACE_GAP, align = "start" }, { canvas, instrument })
        end
        local viewport = ui.col({ gap = 8, w = "full" }, {
            controls,
            if #kinds > 0 then ui.row({ gap = 5, wrap = true, align = "center" }, relationRow) else nil,
            if mode == "graph" then workspace else ui.row({ gap = 7, wrap = true }, { sort, timelineControl, focusControls, count }),
            if mode == "graph" then ui.row({ gap = 12, wrap = true, align = "center" }, {
                count,
                ui.text("● Entity", { size = 11, color = KIND_COLORS.entity }),
                ui.text("● Fact", { size = 11, color = KIND_COLORS.fact }),
                ui.text("● Decision", { size = 11, color = KIND_COLORS.decision }),
                ui.text("● Preference", { size = 11, color = KIND_COLORS.preference }),
            }) else nil,
        })
        return viewport, sorted, focusedEdges, mode
    end

    return { render = render, reset = reset }
end

return { mount = mount }
