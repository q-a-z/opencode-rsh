--!strict
--!native

type Color = { r: number, g: number, b: number }
local colors: { [string]: Color } = {}

local function color(hex: string): Color
    local entry = colors[hex]
    if entry then return entry end
    entry = {
        r = tonumber(hex:sub(2, 3), 16) or 0,
        g = tonumber(hex:sub(4, 5), 16) or 0,
        b = tonumber(hex:sub(6, 7), 16) or 0,
    }
    colors[hex] = entry
    return entry
end

local function pack(r: number, g: number, b: number): number
    return 4278190080 + math.floor(b + 0.5) * 65536 + math.floor(g + 0.5) * 256 + math.floor(r + 0.5)
end

local function new(Images: ImagesService, width: number, height: number, grid: boolean, existing: ImageId?)
    local pixels = buffer.create(width * height * 4)
    local background = buffer.create(width * height * 4)
    local lastBackground = ""
    local image = existing

    local function blend(x: number, y: number, ink: Color, alpha: number)
        if x < 0 or y < 0 or x >= width or y >= height or alpha <= 0 then return end
        local offset = (y * width + x) * 4
        if alpha >= 1 then
            buffer.writeu32(pixels, offset, pack(ink.r, ink.g, ink.b))
            return
        end
        local old = buffer.readu32(pixels, offset)
        local baseR = bit32.band(old, 255)
        local baseG = bit32.band(bit32.rshift(old, 8), 255)
        local baseB = bit32.band(bit32.rshift(old, 16), 255)
        buffer.writeu32(pixels, offset, pack(baseR + (ink.r - baseR) * alpha,
            baseG + (ink.g - baseG) * alpha, baseB + (ink.b - baseB) * alpha))
    end

    local function reset(hex: string)
        if lastBackground ~= hex then
            local base = color(hex)
            local solid = pack(base.r, base.g, base.b)
            local gridPixel = pack(base.r * .8 + 24, base.g * .8 + 26, base.b * .8 + 30)
            for x = 0, width - 1 do buffer.writeu32(background, x * 4, solid) end
            for y = 1, height - 1 do buffer.copy(background, y * width * 4, background, 0, width * 4) end
            if grid then
                for y = 12, height - 8, 16 do
                    for x = 12, width - 8, 16 do buffer.writeu32(background, (y * width + x) * 4, gridPixel) end
                end
            end
            lastBackground = hex
        end
        buffer.copy(pixels, 0, background)
    end

    local function stroke(ax: number, ay: number, bx: number, by: number, hex: string, alpha: number, weight: number)
        local ink = color(hex)
        local dx, dy = bx - ax, by - ay
        local length = math.sqrt(dx * dx + dy * dy)
        if length < 0.1 then return end
        if math.abs(dx) >= math.abs(dy) then
            local radius = weight * length / (2 * math.abs(dx))
            for x = math.max(0, math.ceil(math.min(ax, bx))), math.min(width - 1, math.floor(math.max(ax, bx))) do
                local y = ay + (x - ax) * dy / dx
                for py = math.floor(y - radius), math.ceil(y + radius) do
                    blend(x, py, ink, alpha * math.clamp(radius + .5 - math.abs(py - y), 0, 1))
                end
            end
        else
            local radius = weight * length / (2 * math.abs(dy))
            for y = math.max(0, math.ceil(math.min(ay, by))), math.min(height - 1, math.floor(math.max(ay, by))) do
                local x = ax + (y - ay) * dx / dy
                for px = math.floor(x - radius), math.ceil(x + radius) do
                    blend(px, y, ink, alpha * math.clamp(radius + .5 - math.abs(px - x), 0, 1))
                end
            end
        end
    end

    -- At overview scale the canvas is drawn with solid, pre-tinted single-pixel marks.
    local function inkOnBackground(hex: string, alpha: number): number
        local ink, base = color(hex), color(lastBackground)
        return pack(base.r + (ink.r - base.r) * alpha, base.g + (ink.g - base.g) * alpha,
            base.b + (ink.b - base.b) * alpha)
    end

    local function thinStroke(ax: number, ay: number, bx: number, by: number, hex: string, alpha: number)
        local dx, dy = bx - ax, by - ay
        local ink = inkOnBackground(hex, alpha)
        if math.abs(dx) >= math.abs(dy) then
            if math.abs(dx) < 1 then return end
            local slope = dy / dx
            for x = math.max(0, math.ceil(math.min(ax, bx))), math.min(width - 1, math.floor(math.max(ax, bx))) do
                local y = math.floor(ay + (x - ax) * slope + .5)
                if y >= 0 and y < height then buffer.writeu32(pixels, (y * width + x) * 4, ink) end
            end
        else
            local slope = dx / dy
            for y = math.max(0, math.ceil(math.min(ay, by))), math.min(height - 1, math.floor(math.max(ay, by))) do
                local x = math.floor(ax + (y - ay) * slope + .5)
                if x >= 0 and x < width then buffer.writeu32(pixels, (y * width + x) * 4, ink) end
            end
        end
    end

    local function circle(cx: number, cy: number, radius: number, hex: string, alpha: number, border: string?, borderAlpha: number?, weight: number?)
        local ink = color(hex)
        local outline = color(border or hex)
        local opacity = borderAlpha or 0
        local widthPx = weight or 1
        local endY = math.min(height - 1, math.ceil(cy + radius))
        local endX = math.min(width - 1, math.ceil(cx + radius))
        for y = math.max(0, math.floor(cy - radius)), endY do
            local dy = y - cy
            local edge = math.sqrt(math.max(0, radius * radius - dy * dy))
            for x = math.max(0, math.floor(cx - edge) - 1), math.min(endX, math.ceil(cx + edge) + 1) do
                local dx = x - cx
                local distance = math.sqrt(dx * dx + dy * dy)
                local cover = math.clamp(radius + .5 - distance, 0, 1)
                if cover > 0 then
                    blend(x, y, ink, alpha * cover)
                    if opacity > 0 and distance >= radius - widthPx then blend(x, y, outline, opacity * cover) end
                end
            end
        end
    end

    local function point(x: number, y: number, hex: string, alpha: number)
        local px, py = math.floor(x + .5), math.floor(y + .5)
        if px >= 0 and py >= 0 and px < width and py < height then
            buffer.writeu32(pixels, (py * width + px) * 4, inkOnBackground(hex, alpha))
        end
    end

    local function previewPoints(
        nodes: { { id: string, created: number, kind: string?, pinned: boolean } },
        points: { [string]: { x: number, y: number } }, active: { [string]: boolean }?,
        cutoff: number?, scale: number, ox: number, oy: number,
        palette: { [string]: string }
    )
        local normal, dimmed = {}, {}
        for kind, hex in palette do
            normal[kind] = inkOnBackground(hex, if kind == "entity" then 1 else .78)
            dimmed[kind] = inkOnBackground(hex, .12)
        end
        local pinned = inkOnBackground("#eac078", 1)
        for _, item in nodes do
            local kind = item.kind or "fact"
            if cutoff and kind ~= "entity" and item.created > cutoff then continue end
            local p = points[item.id]
            if not p then continue end
            local x, y = math.floor(p.x * scale + ox + .5), math.floor(p.y * scale + oy + .5)
            if x >= 0 and y >= 0 and x < width and y < height then
                local ink = if active and not active[item.id] then (dimmed[kind] or dimmed.fact)
                    elseif item.pinned then pinned else (normal[kind] or normal.fact)
                buffer.writeu32(pixels, (y * width + x) * 4, ink)
            end
        end
    end

    local function present(): ImageId?
        if not image then image = Images:CreateSurface(width, height) end
        if image then Images:UpdateRgba(image, pixels, width, height) end
        return image
    end

    return { reset = reset, stroke = stroke, thinStroke = thinStroke, circle = circle, point = point, previewPoints = previewPoints, present = present }
end

return { new = new }
