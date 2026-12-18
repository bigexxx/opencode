// The recorded provider request and Rune's live, reconciled window are different
// measurements. Only fetch the former while the Context panel is visible.
const ui = require("@opencode/ui");
const { LINE, LINE_MED, MICRO, fmtNum, bump } = require("./tab_shared");

const labels = {
    agent: ["Agent", "Агент"],
    instructions: ["Instructions", "Инструкции"],
    system: ["System prompt", "Системный промпт"],
    tools: ["Tool definitions", "Описания инструментов"],
    skills: ["Skills", "Навыки"],
    user: ["User messages", "Сообщения пользователя"],
    assistant: ["Assistant messages", "Ответы ассистента"],
    results: ["Tool results", "Результаты инструментов"],
    media: ["Media", "Медиа"],
};

function group(rows) {
    const groups = new Map();
    let total = 0;
    for (const row of rows) {
        if (!row || !Number.isFinite(row.tokens) || row.tokens <= 0 || !Object.hasOwn(labels, row.category)) continue;
        const bucket = groups.get(row.category) || { id: row.category, tokens: 0, items: [] };
        bucket.tokens += row.tokens;
        total += row.tokens;
        if (row.name) bucket.items.push({ name: row.name, tokens: row.tokens });
        groups.set(row.category, bucket);
    }
    const bySize = (a, b) => b.tokens - a.tokens;
    const buckets = Array.from(groups.values()).sort(bySize);
    for (const b of buckets) b.items.sort(bySize);
    return { buckets, total };
}

function load(env, snap) {
    const last = snap.steps[snap.steps.length - 1];
    if (!last || !last.messageID) return { kind: "idle" };
    const sid = snap.sid;
    const id = last.messageID;
    const state = env.state;
    if (state.estimate.id === id) return state.estimate;
    const pending = { kind: "loading", id };
    state.estimate = pending;
    task.spawn(async () => {
        try {
            const res = await env.Server.RequestAsync("GET", `/api/session/${sid}/message/${id}`, null, { timeout: 8 });
            if (state.estimate !== pending) return;
            const message = res && res.ok && res.json && (res.json.data || res.json);
            if (!message) throw new Error("Missing message");
            const rows = message.id === id && message.type === "assistant" && message.contextEstimate;
            const data = group(Array.isArray(rows) ? rows : []);
            state.estimate = data.total ? { kind: "ready", id, ...data } : { kind: "unavailable", id };
        } catch (_) {
            if (state.estimate !== pending) return;
            state.estimate = { kind: "failed", id };
        }
        bump(env);
    });
    return pending;
}

function breakdown(env, view, data, locale) {
    const lang = locale.startsWith("ru") ? 1 : 0;
    const expanded = env.state.expandedSources;
    const children = [
        ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
            ui.text(lang ? "Последний запрос · оценка" : "Last request · estimated input", { ...LINE_MED, color: "text-chrome", shrink: true, truncate: true }),
            ui.text(fmtNum(env, data.total), { ...LINE_MED, tabular: true, color: "text-chrome" }),
        ]),
    ];
    for (const b of data.buckets) {
        const name = labels[b.id][lang];
        const open = expanded.has(b.id);
        const details = b.items.length > 0;
        const percent = Math.round(1000 * b.tokens / data.total) / 10;
        const amount = `${fmtNum(env, b.tokens)} · ${percent || "<0.1"}%`;
        const line = [];
        if (details) line.push(ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }));
        line.push(ui.text(name, { ...LINE, color: "text-chrome", grow: 1, minW: 0, truncate: true }));
        line.push(ui.text(amount, { ...MICRO, tabular: true, color: "text-muted" }));
        children.push(ui.row({
            key: `request-${b.id}`, w: "full", h: 24, gap: 5, align: "center", radius: 4, pl: details ? 0 : 17,
            role: details ? "button" : undefined, label: `${name} · ${amount}`,
            hover: details ? "surface-hover" : undefined,
            onPress: details ? view.Handler(() => {
                if (expanded.has(b.id)) expanded.delete(b.id);
                else expanded.add(b.id);
                bump(env);
            }) : undefined,
        }, line));
        if (open) {
            for (const item of b.items) {
                children.push(ui.row({ w: "full", pl: 22, gap: 6, align: "center", h: 20 }, [
                    ui.text(item.name, { ...MICRO, color: "text-muted", grow: 1, minW: 0, truncate: true, help: item.name }),
                    ui.text(fmtNum(env, item.tokens), { ...MICRO, tabular: true, color: "text-muted" }),
                ]));
            }
        }
    }
    return ui.col({ key: "last-request", w: "full", px: 12, py: 10, gap: 2, radius: 6, fill: "surface-1" }, children);
}

module.exports = { load, breakdown };
