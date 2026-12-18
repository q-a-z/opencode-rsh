const ui = require("@opencode/ui");

const width = 620;
const height = 340;
const turn = Math.PI * 2;
const golden = Math.PI * (3 - Math.sqrt(5));
const fit = () => ({ zoom: 1, x: 0, y: 0 });

function layout(nodes, edges, mode) {
    const positions = new Map();
    const counts = new Map();
    const degrees = new Map();
    for (const edge of edges) {
        degrees.set(edge.from, (degrees.get(edge.from) ?? 0) + 1);
        degrees.set(edge.to, (degrees.get(edge.to) ?? 0) + 1);
    }
    const ordered = [...nodes].sort((a, b) => (degrees.get(b.id) ?? 0) - (degrees.get(a.id) ?? 0));
    const sizes = new Map();
    for (const node of ordered) sizes.set(node.kind, (sizes.get(node.kind) ?? 0) + 1);
    const groups = [...sizes.keys()];
    for (const [index, node] of ordered.entries()) {
        const group = groups.indexOf(node.kind);
        const count = counts.get(group) ?? 0;
        counts.set(group, count + 1);
        const axis = turn * group / groups.length;
        const angle = index * golden;
        const radius = Math.sqrt(index / Math.max(1, ordered.length - 1));
        const spacing = 42 + (130 * count) / Math.max(1, sizes.get(node.kind) - 1);
        positions.set(node.id, mode === "hives"
            ? { x: width / 2 + Math.cos(axis) * spacing, y: height / 2 + Math.sin(axis) * spacing }
            : { x: width / 2 + Math.cos(angle) * radius * 245, y: height / 2 + Math.sin(angle) * radius * 137 });
    }
    if (mode === "hives" || nodes.length > 200) return positions;
    for (let step = 0; step < 16; step += 1) {
        const points = [...positions.values()];
        for (let i = 0; i < points.length; i += 1) {
            for (let j = i + 1; j < points.length; j += 1) {
                const a = points[i];
                const b = points[j];
                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const spacing = Math.max(1, Math.hypot(dx, dy));
                const push = Math.max(0, 27 - spacing) * 0.12 / spacing;
                a.x += dx * push; a.y += dy * push;
                b.x -= dx * push; b.y -= dy * push;
            }
        }
        for (const edge of edges) {
            const a = positions.get(edge.from);
            const b = positions.get(edge.to);
            if (!a || !b) continue;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distance = Math.max(1, Math.hypot(dx, dy));
            const pull = (distance - 105) * 0.013 / distance;
            a.x += dx * pull; a.y += dy * pull;
            b.x -= dx * pull; b.y -= dy * pull;
        }
    }
    return positions;
}

function visible(nodes, edges, state) {
    const dated = nodes.filter((node) => !state.before || !node.created || node.created <= state.before);
    if (!state.focus) return dated;
    const kept = new Set([state.focus]);
    for (let hop = 0; hop < state.depth; hop += 1) {
        const next = new Set(kept);
        for (const edge of edges) {
            if (kept.has(edge.from)) next.add(edge.to);
            if (kept.has(edge.to)) next.add(edge.from);
        }
        if (kept.size === next.size) break;
        for (const id of next) kept.add(id);
    }
    return dated.filter((node) => kept.has(node.id));
}

exports.mount = (Images, refresh) => {
    let sprite;
    let positions;
    let viewport = fit();
    let drag;
    let stamp;
    let imageKey;

    return (view, state, nodes, edges) => {
        if (!nodes.length) return null;
        state.layout ??= "force";
        state.depth ??= 2;
        const arrange = () => {
            viewport = fit();
            stamp = null;
            refresh();
        };
        const toggle = (id, text, action, disabled = false) => ui.button({
            key: id, text, disabled, onPress: view.Handler(action),
        });
        if (stamp?.nodes !== nodes || stamp?.layout !== state.layout) {
            stamp = { nodes, layout: state.layout };
            positions = layout(nodes, state.data.edges, state.layout);
            viewport = fit();
            drag = undefined;
            imageKey = undefined;
        }
        const items = visible(nodes, edges, state);
        const center = { x: width / 2, y: height / 2 };
        const points = new Map(items.map((node) => {
            const p = positions.get(node.id);
            return [node.id, { x: Math.round(center.x + (p.x - center.x) * viewport.zoom + viewport.x),
                y: Math.round(center.y + (p.y - center.y) * viewport.zoom + viewport.y) }];
        }));
        const strokes = edges.flatMap((edge) => {
            const a = points.get(edge.from);
            const b = points.get(edge.to);
            return a && b ? [`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${edge.computed ? "#8291af" : "#91b5e5"}" opacity="0.68"/>`] : [];
        });
        const dots = items.map((node) => {
            const p = points.get(node.id);
            return `<circle cx="${p.x}" cy="${p.y}" r="${node.id === state.selected ? 8 : node.pinned ? 6 : 4}"
                fill="${node.id === state.selected ? "#ffd386" : "#91b5e5"}"/>`;
        });
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${strokes.join("")}${dots.join("")}</svg>`;
        if (svg !== imageKey) {
            if (sprite) Images.Release(sprite);
            sprite = Images.FromSvg(svg);
            imageKey = svg;
        }
        const zoom = (factor, x = center.x, y = center.y) => {
            const next = Math.max(0.25, Math.min(6, viewport.zoom * factor));
            const scale = next / viewport.zoom;
            viewport.x = x - center.x + (viewport.x - x + center.x) * scale;
            viewport.y = y - center.y + (viewport.y - y + center.y) * scale;
            viewport.zoom = next;
            refresh();
        };
        const times = [...new Set(nodes.map((node) => node.created).filter(Number.isFinite))].sort((a, b) => a - b);
        return ui.col({ gap: 8, w: "full" }, [
            ui.row({ gap: 8, wrap: true }, [
                toggle("memory-layout-force", "Force", () => { state.layout = "force"; arrange(); }, state.layout === "force"),
                toggle("memory-layout-hives", "Hives", () => { state.layout = "hives"; arrange(); }, state.layout === "hives"),
                toggle("memory-graph-zoom-in", "+", () => zoom(1.25)),
                toggle("memory-graph-zoom-out", "−", () => zoom(0.8)),
                toggle("memory-graph-fit", "Fit", () => { viewport = fit(); refresh(); }),
                toggle("memory-focus", state.focus ? "Clear focus" : "Focus on neighbors", () => {
                    state.focus = state.focus ? undefined : state.selected;
                    refresh();
                }, !state.focus && !state.selected),
                state.focus ? ui.select({ label: "Relationship depth", value: String(state.depth),
                    options: [1, 2, 3].map((n) => ({ value: String(n), label: String(n) })),
                    onChange: view.Handler(({ value }) => { state.depth = Number(value); refresh(); }) }) : null,
                times.length > 1 ? ui.select({ label: "Show graph up to", value: String(state.before ?? ""),
                    options: [{ value: "", label: "All dates" }, ...times.map((time) => ({ value: String(time), label: new Date(time).toISOString() }))],
                    onChange: view.Handler(({ value }) => { state.before = value ? Number(value) : undefined; refresh(); }) }) : null,
            ]),
            ui.surface({ key: "memory-graph-canvas", w: width, h: height, image: sprite, fit: "fill", label: "Memory graph",
                onPointerDown: view.Handler((event) => {
                    if (event.button !== "left") return;
                    const x = event.nx * width;
                    const y = event.ny * height;
                    const hit = [...points].reverse().find(([, p]) => Math.hypot(p.x - x, p.y - y) <= 11);
                    drag = { id: hit?.[0], x, y };
                    if (drag.id) { state.selected = drag.id; refresh(); }
                }),
                onPointerMove: view.Handler((event) => {
                    if (!drag || !(event.buttons & 1)) return;
                    const x = event.nx * width;
                    const y = event.ny * height;
                    if (drag.id) {
                        const point = positions.get(drag.id);
                        point.x += (x - drag.x) / viewport.zoom;
                        point.y += (y - drag.y) / viewport.zoom;
                    } else {
                        viewport.x += x - drag.x;
                        viewport.y += y - drag.y;
                    }
                    drag.x = x; drag.y = y;
                    refresh();
                }),
                onPointerUp: view.Handler(() => { drag = undefined; }),
                onScroll: view.Handler((event) => zoom(event.dy > 0 ? 0.9 : 1.1, event.nx * width, event.ny * height)),
            }),
        ]);
    };
};
