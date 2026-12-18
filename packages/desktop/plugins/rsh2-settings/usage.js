const ui = require("@opencode/ui");

const dayMs = 86400000;
const dateKey = (when) => new Date(when).toISOString().slice(0, 10);
const tokens = (value) => (value?.input ?? 0) + (value?.output ?? 0) + (value?.reasoning ?? 0) +
    (value?.cache?.read ?? 0) + (value?.cache?.write ?? 0);

function display(value) {
    for (const [size, suffix] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) {
        if (value >= size) return (value / size).toFixed(1) + suffix;
    }
    return String(value);
}

function providers(models) {
    const groups = new Map();
    for (const item of models) {
        const id = item.model.providerID;
        const row = groups.get(id) ?? { id, tokens: 0, steps: 0 };
        row.tokens += tokens(item.tokens);
        row.steps += item.steps;
        groups.set(id, row);
    }
    return Array.from(groups.values()).sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id));
}

exports.mount = (ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Layout = ctx.GetService("Layout");
    const Commands = ctx.GetService("Commands");
    const active = () => Servers.Current() || "local";
    let state;
    let days = 7;

    function load(server) {
        const current = state = { server, pending: true };
        page.Refresh();
        task.spawn(async () => {
            try {
                const response = await Server.RequestAsync("GET", "/api/experimental/session/stats?tools=none&timezone=UTC",
                    undefined, { server });
                if (!response.ok || !response.json?.data) {
                    throw new Error(response.json?.message || response.error || `HTTP ${response.status}`);
                }
                current.data = response.json.data;
            } catch (error) {
                current.error = error.message || String(error);
            } finally {
                current.pending = false;
                if (state === current && active() === server) page.Refresh();
            }
        });
    }

    const page = ctx.AddSettingsPage({
        id: "rsh-usage",
        title: "Usage",
        entries: [{ id: "rsh-usage-tokens", title: "Token history and provider usage" }],
        render(view) {
            const server = active();
            if (state?.server !== server) load(server);
            const actions = ui.row({ gap: 8, wrap: true }, [
                ui.button({ key: "rsh-usage-refresh", text: "Refresh", disabled: state.pending,
                    onPress: view.Handler(() => load(server)) }),
                ui.button({ key: "rsh-usage-quotas", text: "Provider limits",
                    onPress: view.Handler(() => Commands.Run("usage.view")) }),
            ]);
            const data = state.data;
            if (!data) return ui.col({ gap: 12 }, [actions, ui.text(state.error ?? "Loading usage…")]);
            const activity = data.activity ?? [];
            const hasDaily = activity.length === 0 || activity.every((day) => typeof day.tokens === "number");
            const daily = new Map(activity.map((day) => [day.date, day.tokens ?? 0]));
            const peak = Math.max(0, ...daily.values());
            const today = Math.floor(Date.now() / dayMs) * dayMs;
            const getDay = (offset) => {
                const date = dateKey(today - offset * dayMs);
                const count = daily.get(date) ?? 0;
                return { date, count, help: `${date} · ${display(count)} tokens` };
            };
            const totalRow = (id, title, value) => ui.settingsRow({ id: "rsh-usage-" + id, title }, ui.text(value));
            const chart = hasDaily ? ui.col({ w: "full", gap: 8 }, [
                ui.text("Token activity · 13 weeks", { weight: "semibold" }),
                ui.row({ gap: 3, wrap: true }, Array.from({ length: 13 }, (_, week) => ui.col({ gap: 3 },
                    Array.from({ length: 7 }, (_, index) => {
                        const day = getDay(90 - (week * 7 + index));
                        return ui.box({ key: day.date, w: 12, h: 12, radius: 3,
                            fill: day.count ? "accent" : "surface-hover",
                            opacity: day.count ? 0.22 + 0.78 * (day.count / peak) : 1, help: day.help });
                    }),
                ))),
                ui.row({ gap: 8 }, [7, 30].map((span) => ui.button({ key: "rsh-usage-trend-" + span,
                    text: span + " days", variant: days === span ? "neutral" : "ghost",
                    onPress: view.Handler(() => { days = span; page.Refresh(); }) }))),
                ui.row({ key: "rsh-usage-trend-bars-" + days, w: "full", h: 60, gap: 3, align: "end" },
                    Array.from({ length: days }, (_, index) => {
                        const day = getDay(days - 1 - index);
                        return ui.box({ key: day.date, w: 6, grow: 1,
                            h: Math.max(2, 60 * day.count / Math.max(1, peak)), radius: 2,
                            fill: day.count ? "accent" : "surface-hover", help: day.help });
                    })),
            ]) : ui.text("Daily token history requires a gateway that reports daily totals.", { wrap: true });
            const rows = providers(data.models ?? []).map((provider) => ui.settingsRow({
                id: "usage-provider-" + provider.id, title: provider.id, description: display(provider.steps) + " model steps",
            }, ui.text(display(provider.tokens) + " tokens")));
            return ui.col({ w: "full", gap: 16 }, [actions, ui.settingsList({ title: "Overview" }, [
                totalRow("total", "Total tokens", display(tokens(data.tokens))),
                totalRow("today", "Today (UTC)", hasDaily && getDay(0).count ? display(getDay(0).count) : "—"),
                totalRow("peak", "Peak day", hasDaily && peak ? display(peak) : "—"),
                totalRow("days", "Active days", String(hasDaily ? activity.filter((day) => day.tokens > 0).length : data.activeDays ?? 0)),
            ]), chart, ui.settingsList({ title: "Providers" },
                rows.length ? rows : [ui.text("No provider usage recorded.")])]);
        },
    });
    ctx.AddCommand({ id: "rsh.usage", title: "RSH: Usage", run: () => Layout.OpenSettings("rsh-usage") });
};
