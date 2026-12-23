// View usage (`composer/commands.tsx:90-130`, `usage/dialog.tsx`, `usage/machine.ts`): the
// location's OpenCode Go allowance and Console budgets, read from the server each time the
// dialog opens. Limits read before show while the new read runs; a read that fails, or takes
// longer than 15 s, offers Try again; a server not signed in to Console says so.

const plugin = require("@opencode/plugin");
let _limits = null;
function getLimits() {
    return _limits || (_limits = require("./limits.js"));
}
let _machine = null;
function getMachine() {
    return _machine || (_machine = require("./machine.js"));
}
let _view = null;
function getView() {
    return _view || (_view = require("./view.js"));
}

// Canonical palette slot matching the former `commands::order::USAGE_VIEW`.
const PALETTE_ORDER = 560;
const WEEKLY_INTERVAL = 300;
const PLANS = [
    { name: "ChatGPT", short: "OpenAI" },
    { name: "Claude Code", short: "Claude" },
    { name: "Fable", short: "Fable" },
];

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const Layout = ctx.GetService("Layout");
    const Composer = ctx.GetService("Composer");
    const Models = ctx.GetService("Models");
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Dialog = ctx.GetService("Dialog");
    const Commands = ctx.GetService("Commands");
    const System = ctx.GetService("System");
    const Theme = ctx.GetService("Theme");

    const changed = ctx.CreateSignal();
    const state = {
        weekly: { kind: "idle", rows: [] },
        cache: {},
        syncedKeys: {},
        // Start `true` so the first resolved fetch after waking from dormancy authoritatively clears
        // host-retained badges/Go usage when signed out or limits are empty; skip clearing on a
        // pre-fetch cache miss until this VM has resolved a read.
        badgesPublished: true,
        goPublished: true,
        resolvedAny: false,
        modelPickerOpen: false,
        catalogEpoch: 0,
        // Monotonic invalidation counter so in-flight responses from a prior account or workspace
        // never repopulate the cache after an account switch or sign-out.
        invalidationGen: 0,
        // Compact signature of Console/Go providers & workspace names (never retains `Models.List()`).
        workspaceSig: null,
        // Compact per-catalog set of Console-served provider IDs (never retains `Models.List()`).
        servedProviders: null,
        lastPublished: null,
        // Write-through caches kept fresh by `Server.Connected` and `I18n.Changed` (both sort ahead of
        // `Sessions.RoutedChanged` in `fire_watched`) so `RoutedChanged` skips redundant bridge reads.
        currentServer: null,
        currentLocale: null,
    };

    let weeklyTimer = null;
    function cancelWeekly() {
        if (weeklyTimer != null) task.cancel(weeklyTimer);
        weeklyTimer = null;
    }

    function refreshWeekly() {
        if (!Server.IsLive() || state.weekly.kind === "loading") return;
        cancelWeekly();
        const request = { kind: "loading", rows: state.weekly.rows.length ? state.weekly.rows : PLANS };
        state.weekly = request;
        changed.Fire();
        const directory = Server.EncodeUri(Composer.Directory());
        task.spawn(async () => {
            const rows = PLANS.map(plan => ({ ...plan, left: null }));
            for (const provider of ["openai", "claude-agent"]) {
                if (state.weekly !== request) return;
                const path = `/api/provider/${provider}/usage?location%5Bdirectory%5D=${directory}`;
                const res = await Server.RequestAsync("GET", path, null, { timeout: 15 }).catch(() => null);
                if (state.weekly !== request) return;
                if (!res || !res.ok || !res.json) continue;
                const usage = res.json.data || res.json;
                for (const window of usage.windows || []) {
                    const fable = window.name.toLowerCase().includes("fable");
                    if (window.name !== "Weekly" && !fable) continue;
                    const plan = rows[provider === "openai" ? 0 : fable ? 2 : 1];
                    plan.left = Math.round(window.remainingPercent);
                    plan.reset = window.resetsAt;
                }
            }
            state.weekly = { kind: "ready", rows, at: System.Now() };
            weeklyTimer = task.delay(WEEKLY_INTERVAL, () => {
                weeklyTimer = null;
                refreshWeekly();
            });
            changed.Fire();
        });
    }

    function refreshIfDue() {
        if (state.weekly.kind === "idle" || (state.weekly.kind === "ready" && System.Now() - state.weekly.at >= WEEKLY_INTERVAL * 1000)) refreshWeekly();
    }

    function openUsage() {
        refreshWeekly();
        getDialog().openDialog();
    }

    ctx.AddSlot({
        id: "weekly-balances",
        at: "session.header",
        order: 5,
        render(v, props) {
            if (!props.active || !state.weekly.rows.length) return null;
            const version = `${changed.Version()}:${props.compact}:${I18n.Locale().id}`;
            return v.Memo("weekly-balances", version, () =>
                getView().weeklyHeader(I18n, state.weekly.rows, props.compact, openUsage)
            );
        },
    });

    ctx.AddTitlebarItem({
        id: "weekly",
        show() {
            if (!state.weekly.rows.length || (!Layout.Narrow() && Sessions.Routed() != null)) return null;
            const available = state.weekly.rows.filter(r => r.left != null);
            if (!available.length) return null;
            const label = available.map(r => `${r.short}\u00a0${r.left}%`).join("\u2002");
            const title = available.map(r => `${r.name} ${r.left}%`).join(" · ");
            return { label, title: `${I18n.T("usage.go.weekly")} · ${I18n.T("usage.budget.left", { amount: title })}`, icon: "window-analytics" };
        },
        run: openUsage,
    });

    let _sync = null;
    function getSync() {
        return _sync || (_sync = require("./sync.js").create({
            I18n,
            Composer,
            Models,
            Sessions,
            Server,
            state,
            readServer,
            readLocale,
            cacheKey,
            isServedEntry,
            clearCache,
            publishBadges,
            reloadOpenDialog,
            ensureLimitsForActiveModel,
            getLimits,
        }));
    }

    let _dialog = null;
    function getDialog() {
        return _dialog || (_dialog = require("./dialog.js").create({
            I18n,
            Composer,
            Models,
            Sessions,
            Server,
            Dialog,
            Commands,
            System,
            Theme,
            changed,
            state,
            cacheKey,
            computeWorkspaceSig: (models) => getSync().computeWorkspaceSig(models),
            publishBadges,
            getLimits,
            getMachine,
            getView,
        }));
    }

    function readServer() {
        state.currentServer = Servers.Current() || "";
        return state.currentServer;
    }

    function readLocale() {
        state.currentLocale = I18n.Locale().id;
        return state.currentLocale;
    }

    function clearCache(clearPublished) {
        state.invalidationGen++;
        cancelWeekly();
        state.weekly = { kind: "idle", rows: [] };
        changed.Fire();
        refreshWeekly();
        for (const k of Object.keys(state.cache)) {
            delete state.cache[k];
        }
        for (const k of Object.keys(state.syncedKeys)) {
            delete state.syncedKeys[k];
        }
        state.lastPublished = null;
        if (clearPublished) {
            state.resolvedAny = true;
            publishBadges();
        }
    }

    function cacheKey(directory) {
        return `${readServer()}\n${directory}`;
    }

    function isServedEntry(m) {
        return (
            m.providerId !== "opencode-go" &&
            (m.providerId === "opencode" || m.integration === "opencode")
        );
    }

    function recordServedProviders(models, server, epoch) {
        const set = {};
        let any = false;
        for (const m of models) {
            if (isServedEntry(m)) {
                set[m.providerId] = true;
                any = true;
            }
        }
        state.servedProviders = { server, epoch, set, any };
        return set;
    }

    function hasNoServedModels(server) {
        return (
            state.servedProviders != null &&
            state.servedProviders.server === server &&
            state.servedProviders.epoch === state.catalogEpoch &&
            !state.servedProviders.any
        );
    }

    function isServedProvider(providerId, server) {
        if (providerId === "opencode-go") {
            return false;
        }
        if (providerId === "opencode") {
            return true;
        }
        const srv = server != null ? server : readServer();
        if (
            state.servedProviders != null &&
            state.servedProviders.server === srv &&
            state.servedProviders.epoch === state.catalogEpoch
        ) {
            return state.servedProviders.set[providerId] === true;
        }
        const set = recordServedProviders(Models.List(), srv, state.catalogEpoch);
        return set[providerId] === true;
    }

    function publishBadgesFor(directory, server, locale) {
        const key = `${server}\n${directory}`;
        if (state.cache[key] == null && !state.resolvedAny) {
            return;
        }
        getSync().publishBadgesFor(directory, server, locale);
    }

    function publishBadges() {
        publishBadgesFor(Composer.Directory(), readServer(), null);
    }

    // Match `createUsageLimits` (`packages/app/src/usage/model.tsx`, `opencode#66845`): only
    // OpenCode Console limits models, so load limits automatically once a Console model is active.
    function ensureLimitsForActiveModel(directory, server) {
        const hasTarget = directory != null && server != null;
        if (!hasTarget && !Server.IsLive()) {
            return;
        }
        const dir = hasTarget ? directory : Composer.Directory();
        const srv = hasTarget ? server : readServer();
        const key = `${srv}\n${dir}`;
        if (state.cache[key] != null || state.syncedKeys[key] || hasNoServedModels(srv)) {
            return;
        }
        if (hasTarget && !Server.IsLive()) {
            return;
        }
        const cm = Composer.Model();
        if (cm == null) {
            return;
        }
        if (isServedProvider(cm.providerId, srv)) {
            getSync().refreshForPicker();
        }
    }

    function closeState() {
        if (_dialog != null) {
            _dialog.closeState();
        }
    }

    function reloadOpenDialog() {
        if (_dialog != null) {
            _dialog.reloadOpenDialog();
        }
    }

    let commandReg = null;
    let dialogReg = null;

    function register() {
        if (commandReg != null) {
            commandReg.Withdraw();
        }
        if (dialogReg != null) {
            dialogReg.Withdraw();
        }

        commandReg = ctx.AddCommand({
            id: "view",
            title: I18n.T("command.usage.view"),
            description: I18n.T("command.usage.view.description"),
            order: PALETTE_ORDER,
            slash: { name: "usage" },
            enabled: () => Composer.Active() || Server.IsLive(),
            run: openUsage,
        });

        dialogReg = ctx.AddDialog({
            id: "main",
            title: I18n.T("usage.title"),
            size: "normal",
            layer: "standard",
            radius: 12,
            hideScrollbar: true,
            render: (v, props) => {
                if (
                    _dialog == null &&
                    (!props.data || typeof props.data !== "object" || typeof props.data.load !== "string")
                ) {
                    return null;
                }
                return getDialog().render(v, props);
            },
            onDismiss: closeState,
        });
    }

    register();
    I18n.Changed.Connect((localeId) => {
        state.currentLocale = typeof localeId === "string" ? localeId : I18n.Locale().id;
        register();
        publishBadges();
    });
    Composer.PickerChanged.Connect((kind) => {
        state.modelPickerOpen = kind === "model";
        if (state.modelPickerOpen) {
            publishBadges();
            getSync().refreshForPicker();
        } else if (kind == null) {
            ensureLimitsForActiveModel();
        }
    });

    function onAccountChanged() {
        state.catalogEpoch++;
        state.servedProviders = null;
        state.workspaceSig = null;
        clearCache(true);
        reloadOpenDialog();
        if (state.modelPickerOpen) {
            getSync().refreshForPicker();
        } else {
            ensureLimitsForActiveModel();
        }
    }

    Models.Changed.Connect(() => {
        getSync().onModelsChanged();
    });
    Sessions.RoutedChanged.Connect((s) => {
        refreshIfDue();
        const dir =
            s != null && typeof s.directory === "string" && s.directory !== ""
                ? s.directory
                : Composer.Directory();
        const server = state.currentServer != null ? state.currentServer : readServer();
        publishBadgesFor(dir, server, state.currentLocale);
        ensureLimitsForActiveModel(dir, server);
    });
    Server.Connected.Connect(() => {
        readServer();
        state.catalogEpoch++;
        state.servedProviders = null;
        state.workspaceSig = null;
        clearCache(false);
        reloadOpenDialog();
        publishBadges();
        ensureLimitsForActiveModel();
    });
    Server.OnEvent("credential.switched").Connect(onAccountChanged);
    Server.OnEvent("credential.updated").Connect(onAccountChanged);
    Server.OnEvent("integration.updated").Connect(onAccountChanged);
    Server.OnEvent("session.execution.succeeded").Connect((event) => {
        refreshIfDue();
        getSync().onSessionSucceeded(event);
    });
    ensureLimitsForActiveModel();

    refreshWeekly();
    ctx.Disposing.Connect(() => {
        cancelWeekly();
        state.weekly = { kind: "idle", rows: [] };
        closeState();
    });
});
