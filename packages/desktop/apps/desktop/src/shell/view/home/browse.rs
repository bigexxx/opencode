//! The project and session-history browser on desktop (`home/projects/browse-view.tsx`, e85035a36c).
//!
//! On split `wasm32` builds, list filtering, virtualization, key handling, and rendering sit behind
//! `#[rune::split("workspace_tools")]` in `crate::new_worktree::split` while `Browser` state stays eager.
use super::*;
use crate::new_worktree::split;
use crate::projects::home::HistoryMatches;
use crate::{servers::runtime, widgets};
use opencode_kit::async_task::AsyncLatest;
use opencode_kit::servers::ServerKey;
use opencode_kit::session_search::{Context, ResultRow};
use opencode_search::case_fold::LowerQuery;
use opencode_ui::popover::ViewportWindow;
use opencode_ui::virtual_key::{format_index_key, with_prefixed_key, with_stack_key_parts};
use rune::{Key, KeyEvent, TextEdit};
use rune_kit::TextInput;
use rustc_hash::FxHashSet;

pub const OVERLAY_ID: &str = "dialog.home_browse";

const ROW_H: f32 = 32.0;
const MATCH_H: f32 = 48.0;
const HEADER_H: f32 = 16.0;
const ROW_GAP: f32 = 2.0;
/// Vertical chrome inside the `Normal` dialog card (`padding(16) * 2 + gap(10) * 2 + UI_MED(16) + TextInput(28)`).
const CARD_CHROME_H: f32 = 16.0 * 2.0 + 10.0 * 2.0 + 16.0 + 28.0;
/// Row-count threshold above which [`view`] collapses offscreen rows into exact-height spacers.
const WINDOW_THRESHOLD: usize = 24;
const SCROLL_KEY: &str = "browse-projects-scroll";
const LIST_KEY: &str = "browse-projects-list";

pub(crate) use crate::projects::home::Browser;

enum Event {
    Browse { restore_focus: Option<String>, restore_composer: bool },
    Project {
        server: ServerKey,
        project: model::Project,
        sessions: Vec<(String, String)>,
        restore_focus: Option<String>,
        restore_composer: bool,
    },
    Query(HistoryMatches),
    Answer(Option<Vec<ResultRow>>),
    Close,
}

fn apply(state: &mut Browser, event: Event) {
    if let Browser::History { matches: HistoryMatches::Loading(worker), .. } = state
        && !matches!(&event, Event::Answer(_))
    {
        worker.cancel();
    }
    step(state, event);
}

fn step(state: &mut Browser, event: Event) {
    *state = match event {
        Event::Query(next) => {
            match state {
                Browser::History { matches, selected, .. } => {
                    *matches = next;
                    *selected = 0;
                }
                Browser::Projects { selected, .. } => *selected = 0,
                Browser::Closed => {}
            }
            return;
        }
        Event::Answer(rows) => {
            if let Browser::History { matches, .. } = state {
                *matches = rows.map_or(HistoryMatches::Failed, HistoryMatches::Ready);
            }
            return;
        }
        Event::Close => Browser::Closed,
        Event::Browse { restore_focus, restore_composer } => Browser::Projects {
            search: TextEdit::default(),
            selected: 0,
            restore_focus,
            restore_composer,
        },
        Event::Project { server, project, sessions, restore_focus, restore_composer } => Browser::History {
            search: TextEdit::default(),
            server,
            project,
            sessions,
            matches: HistoryMatches::Idle,
            selected: 0,
            restore_focus,
            restore_composer,
        },
    };
}

fn capture_restore(s: &App, tx: &Tx) -> (Option<String>, bool) {
    match &s.kernel.slots.get(&crate::projects::HOME_STATE).browser {
        Browser::Projects { restore_focus, restore_composer, .. }
        | Browser::History { restore_focus, restore_composer, .. } => (restore_focus.clone(), *restore_composer),
        Browser::Closed => (tx.focused().map(str::to_owned), s.composer.focused),
    }
}

fn dismiss(s: &mut App, restore: bool, tx: &mut Tx) {
    let saved = match &s.kernel.slots.get(&crate::projects::HOME_STATE).browser {
        Browser::Projects { restore_focus, restore_composer, .. }
        | Browser::History { restore_focus, restore_composer, .. } => (restore_focus.clone(), *restore_composer),
        Browser::Closed => (None, false),
    };
    apply(&mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser, Event::Close);
    opencode_kernel::AppOverlays::on_overlay_closed(s, OVERLAY_ID);
    tx.instant();
    if !restore {
        return;
    }
    let (return_focus, restore_composer) = saved;
    if restore_composer && s.has_composer() && crate::auto_focus_composer(tx) {
        s.composer.focused = true;
        tx.return_focus("prompt", tx.focus_visible());
    } else if let Some(key) = return_focus {
        tx.return_focus(key, tx.focus_visible());
    }
}

#[cfg(all(target_arch = "wasm32", rune_wasm_split))]
pub(crate) fn begin_unloaded_history(s: &mut App, key: &ServerKey, project: &model::Project, tx: &mut Tx) -> bool {
    let was_open = !matches!(s.kernel.slots.untracked(&crate::projects::HOME_STATE).browser, Browser::Closed);
    let (restore_focus, restore_composer) = capture_restore(s, tx);
    s.composer.focused = false;
    apply(&mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser, Event::Project {
        server: key.clone(),
        project: project.clone(),
        sessions: Vec::new(),
        restore_focus: restore_focus.clone(),
        restore_composer,
    });
    if !was_open {
        split::actions::push_pending_overlay(s, OVERLAY_ID, restore_focus);
    }
    tx.instant();
    was_open
}

#[cfg(all(target_arch = "wasm32", rune_wasm_split))]
pub(crate) fn close_unloaded_silent(s: &mut App) {
    if !matches!(s.kernel.slots.untracked(&crate::projects::HOME_STATE).browser, Browser::Closed) {
        apply(&mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser, Event::Close);
    }
    opencode_kernel::AppOverlays::on_overlay_closed(s, OVERLAY_ID);
}

pub(crate) fn close_impl(s: &mut App, tx: &mut Tx) {
    dismiss(s, true, tx);
}

pub(crate) fn close(s: &mut App, tx: &mut Tx) {
    #[cfg(not(all(target_arch = "wasm32", rune_wasm_split)))]
    (split::eager_module().browse_close)(s, tx);
    #[cfg(all(target_arch = "wasm32", rune_wasm_split))]
    {
        if let Some(m) = split::ready_module(s) { (m.browse_close)(s, tx); } else { dismiss(s, true, tx); }
        split::actions::cancel_pending_browse(s);
    }
}

pub(crate) fn open_impl(s: &mut App, tx: &mut Tx) {
    let (restore_focus, restore_composer) = capture_restore(s, tx);
    s.composer.focused = false;
    apply(&mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser, Event::Browse {
        restore_focus: restore_focus.clone(),
        restore_composer,
    });
    opencode_kernel::AppOverlays::on_overlay_opened(s, OVERLAY_ID, restore_focus);
    tx.instant();
    tx.focus("browse-query", false);
}

pub(crate) fn history_impl(s: &mut App, key: &ServerKey, project: &model::Project, tx: &mut Tx) {
    let (restore_focus, restore_composer) = capture_restore(s, tx);
    let sessions = runtime::with_server(s, key, |s| {
        let mut rows: Vec<_> = s.sessions.iter().filter(|i| !i.is_archived() && i.parent.is_none()
            && s.project_for_session(i).is_some_and(|p| p.id == project.id && p.directory == project.directory)).collect();
        rows.sort_by_key(|i| std::cmp::Reverse(s.recent_page.active_ms(i)));
        rows.into_iter().map(|i| (i.id.to_string(), title_of(i).to_owned())).collect()
    }).unwrap_or_default();
    s.composer.focused = false;
    apply(&mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser, Event::Project {
        server: key.clone(),
        project: project.clone(),
        sessions,
        restore_focus: restore_focus.clone(),
        restore_composer,
    });
    opencode_kernel::AppOverlays::on_overlay_opened(s, OVERLAY_ID, restore_focus);
    tx.instant();
    tx.focus("browse-query", false);
}

pub(crate) fn history(s: &mut App, key: &ServerKey, project: &model::Project, tx: &mut Tx) {
    #[cfg(not(all(target_arch = "wasm32", rune_wasm_split)))]
    (split::eager_module().browse_history)(s, key, project, tx);
    #[cfg(all(target_arch = "wasm32", rune_wasm_split))]
    if let Some(m) = split::ready_module(s) {
        split::actions::cancel_pending_browse(s);
        (m.browse_history)(s, key, project, tx);
    } else {
        split::actions::request_browse_history(s, key, project, tx);
    }
}

fn query_changed(s: &mut App, tx: &mut Tx) {
    let browser = &s.kernel.slots.untracked(&crate::projects::HOME_STATE).browser;
    let next = if let Browser::History { server, project, search, .. } = browser
        && !search.text.trim().is_empty()
    {
        let query = search.text.trim().to_owned();
        let key = server.clone();
        // Unversioned folders share the "global" ID. Git projects include all their worktrees.
        let (directory, project_id) = if project.id.is_empty() || project.id == "global" {
            (Some(project.directory.clone()), None)
        } else {
            (None, Some(project.id.clone()))
        };
        #[cfg(not(target_arch = "wasm32"))]
        let connection = runtime::live_server_for_key(s, &key);
        #[cfg(target_arch = "wasm32")]
        let connection = runtime::with_server_no_snap(s, &key, |s| s.live_server_cloned()).flatten()
            .filter(|_| !runtime::signed_out(&key));
        if let Some(server) = connection {
            let worker = s.launch.inbox_wake.clone().map_or_else(AsyncLatest::default, AsyncLatest::new)
                .debounce(std::time::Duration::from_millis(150));
            worker.request(query, move |q| async move {
                let mut rows = server.search_sessions(&q, directory.as_deref(), project_id.as_deref(), false).await.ok()?;
                // Older servers may ignore the project parameter.
                rows.retain(|r| r.session.parent.is_none() && !r.session.is_archived()
                    && project_id.as_deref().is_none_or(|id| r.session.project.as_str() == id)
                    && directory.as_deref().is_none_or(|dir| opencode_kit::path::same(dir, &r.session.directory)));
                Some(rows)
            });
            HistoryMatches::Loading(Box::new(worker))
        } else {
            HistoryMatches::Idle
        }
    } else {
        HistoryMatches::Idle
    };
    apply(&mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser, Event::Query(next));
    tx.read_scroll_offset(SCROLL_KEY, |_: &mut App, pos, tx| {
        if pos.is_some_and(|p| p.offset[1] > 0.0) {
            tx.scroll_to(SCROLL_KEY, 0.0, 0.0);
        } else {
            tx.live_only();
        }
    });
    tx.instant();
}

pub(crate) fn poll_history(s: &mut App, tx: &mut Tx) -> bool {
    let Browser::History { matches: HistoryMatches::Loading(worker), .. } =
        &s.kernel.slots.untracked(&crate::projects::HOME_STATE).browser else { return false };
    let Some(rows) = worker.take() else { return false };
    apply(&mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser, Event::Answer(rows));
    tx.instant();
    true
}

#[derive(Clone, Copy)]
enum BrowseRow<'a> {
    Project { server: &'a ServerKey, project: &'a model::Project },
    Back,
    NewSession { server: &'a ServerKey, directory: &'a str },
    Session { server: &'a ServerKey, id: &'a str, title: &'a str, hit: Option<&'a Context> },
}

enum ActivatedRow {
    Project { server: ServerKey, project: model::Project },
    Back,
    NewSession { server: ServerKey, directory: String },
    Session { server: ServerKey, id: String },
}

impl BrowseRow<'_> {
    fn height(self) -> f32 {
        if matches!(self, Self::Session { hit: Some(_), .. }) { MATCH_H } else { ROW_H }
    }

    fn with_key<R>(self, f: impl FnOnce(&str) -> R) -> R {
        match self {
            Self::Project { server, project } => {
                with_stack_key_parts(&["browse-", server.as_str(), "-", project.id.as_str()], f)
            }
            Self::Back => f("browse-back"),
            Self::NewSession { .. } => f("browse-new"),
            Self::Session { id, .. } => with_prefixed_key("browse-", id, f),
        }
    }

    fn to_activated(self) -> ActivatedRow {
        match self {
            Self::Project { server, project } => ActivatedRow::Project { server: server.clone(), project: project.clone() },
            Self::Back => ActivatedRow::Back,
            Self::NewSession { server, directory } => ActivatedRow::NewSession { server: server.clone(), directory: directory.to_owned() },
            Self::Session { server, id, .. } => ActivatedRow::Session { server: server.clone(), id: id.to_owned() },
        }
    }
}

#[derive(Clone, Copy)]
enum BrowseItem<'a> {
    Header(&'a str),
    Row(BrowseRow<'a>),
}

struct Collected<'a> {
    items: Vec<BrowseItem<'a>>,
    row_count: usize,
    content_h: f32,
}

fn selected_index(s: &App) -> Option<usize> {
    match &s.kernel.slots.get(&crate::projects::HOME_STATE).browser {
        Browser::Projects { selected, .. } | Browser::History { selected, .. } => Some(*selected),
        Browser::Closed => None,
    }
}

fn visit_projects<'a>(
    server: &'a ServerKey,
    projects: impl IntoIterator<Item = &'a model::Project>,
    query: &LowerQuery<'_>,
    visit: &mut impl FnMut(BrowseItem<'a>) -> bool,
) -> bool {
    for project in projects {
        if !query.matches(&project.name) && !query.matches(&project.directory) {
            continue;
        }
        if !visit(BrowseItem::Row(BrowseRow::Project { server, project })) {
            return false;
        }
    }
    true
}

fn for_each_item<'a>(s: &'a App, mut visit: impl FnMut(BrowseItem<'a>) -> bool) {
    let home = s.kernel.slots.get(&crate::projects::HOME_STATE);
    match &home.browser {
        Browser::Closed => {}
        Browser::Projects { search, .. } => {
            let query = LowerQuery::new(&search.text);
            if home.servers.is_empty() {
                visit_projects(runtime::active(s), s.used_projects(), &query, &mut visit);
            } else {
                let multi = home.servers.len() > 1;
                for server in &home.servers {
                    if multi && !visit(BrowseItem::Header(server.label.as_str())) {
                        break;
                    }
                    if !visit_projects(&server.key, &server.projects, &query, &mut visit) {
                        break;
                    }
                }
            }
        }
        Browser::History { search, server, project, sessions, matches, .. } => {
            let q = search.text.trim();
            if q.is_empty() && (!visit(BrowseItem::Row(BrowseRow::Back))
                || !visit(BrowseItem::Row(BrowseRow::NewSession { server, directory: project.directory.as_str() })))
            {
                return;
            }
            let query = LowerQuery::new(q);
            let on_active = server == runtime::active(s);
            let archived_ids: Option<FxHashSet<&'a str>> = if on_active {
                let archived = s.inbox_archived();
                (!archived.is_empty()).then(|| archived.iter().map(|a| a.id.as_str()).collect())
            } else {
                None
            };
            let is_archived = |id: &str| {
                on_active
                    && (s.session(id).is_some_and(|i| i.is_archived())
                        || archived_ids.as_ref().is_some_and(|set| set.contains(id)))
            };
            let mut shown = FxHashSet::default();
            if let HistoryMatches::Ready(rows) = matches {
                for row in rows {
                    let id = row.session.id.as_str();
                    if is_archived(id) || !shown.insert(id) { continue; }
                    let title = &row.session.title;
                    if !visit(BrowseItem::Row(BrowseRow::Session { server, id, title, hit: row.context.as_deref() })) {
                        return;
                    }
                }
            }
            for (id, title) in sessions {
                if is_archived(id) || !query.matches(title) || shown.contains(id.as_str()) {
                    continue;
                }
                if !visit(BrowseItem::Row(BrowseRow::Session { server, id, title, hit: None })) {
                    break;
                }
            }
        }
    }
}

fn for_each_row<'a>(s: &'a App, mut visit: impl FnMut(BrowseRow<'a>) -> bool) {
    for_each_item(s, |item| match item {
        BrowseItem::Header(_) => true,
        BrowseItem::Row(row) => visit(row),
    });
}

fn collect_items(s: &App) -> Collected<'_> {
    let cap = match &s.kernel.slots.get(&crate::projects::HOME_STATE).browser {
        Browser::History { search, sessions, .. } if search.text.is_empty() => sessions.len().saturating_add(2),
        _ => 0,
    };
    let mut items = Vec::with_capacity(cap);
    let mut row_count = 0usize;
    let mut content_h = 0.0_f32;
    for_each_item(s, |item| {
        if !items.is_empty() {
            content_h += ROW_GAP;
        }
        match item {
            BrowseItem::Header(_) => content_h += HEADER_H,
            BrowseItem::Row(row) => {
                content_h += row.height();
                row_count += 1;
            }
        }
        items.push(item);
        true
    });
    Collected { items, row_count, content_h }
}

fn step_row(s: &App, selected: usize, forward: bool) -> Option<(usize, BrowseRow<'_>)> {
    if forward {
        let want = selected.checked_add(1);
        let mut count = 0usize;
        let mut first = None;
        let mut after = None;
        for_each_row(s, |row| {
            if count == 0 {
                first = Some(row);
            }
            if want == Some(count) {
                after = Some(row);
                return false;
            }
            count += 1;
            true
        });
        if let (Some(next), Some(row)) = (want, after) {
            Some((next, row))
        } else {
            first.map(|row| (0, row))
        }
    } else {
        let mut count = 0usize;
        let mut prev = None;
        let mut last = None;
        let mut before = None;
        for_each_row(s, |row| {
            if selected > 0 && count == selected - 1 {
                before = Some(row);
            }
            prev = last;
            last = Some(row);
            let stop = selected > 0 && count == selected;
            count += 1;
            !stop
        });
        if selected == 0 {
            last.map(|row| (count - 1, row))
        } else if count > selected {
            before.map(|row| (selected - 1, row))
        } else if let Some(row) = prev {
            Some((count - 2, row))
        } else {
            last.map(|row| (0, row))
        }
    }
}

fn pick_row(s: &App, selected: usize) -> Option<BrowseRow<'_>> {
    let mut idx = 0usize;
    let mut chosen = None;
    for_each_row(s, |row| {
        chosen = Some(row);
        let stop = idx == selected;
        idx += 1;
        !stop
    });
    chosen
}

fn activate_row(s: &mut App, row: ActivatedRow, tx: &mut Tx) {
    match row {
        ActivatedRow::Project { server, project } => history_impl(s, &server, &project, tx),
        ActivatedRow::Back => open_impl(s, tx),
        ActivatedRow::NewSession { server, directory } => {
            dismiss(s, false, tx);
            runtime::switch(s, &server);
            s.new_session_in(&directory, tx);
        }
        ActivatedRow::Session { server, id } => {
            let Browser::History { search, matches, .. } = &s.kernel.slots.get(&crate::projects::HOME_STATE).browser else { return };
            let result = match matches {
                HistoryMatches::Ready(rows) => rows.iter().find(|r| r.session.id == id),
                _ => None,
            };
            let session = result.map(|row| row.session.clone());
            let hit = result.and_then(|row| row.context.clone());
            let query = search.text.trim().to_owned();
            dismiss(s, false, tx);
            runtime::switch(s, &server);
            if let Some(info) = session && s.session(&id).is_none() {
                s.sessions.push(info);
            }
            s.open(hit.as_ref().map_or(&id, |c| c.session.as_ref()), tx);
            if let Some(hit) = hit && let Some(message) = &hit.message {
                s.open_find_at(hit.find_text(&query), message, tx);
            }
        }
    }
}

pub(crate) fn key(s: &mut App, ev: &KeyEvent, tx: &mut Tx) -> bool {
    #[cfg(not(all(target_arch = "wasm32", rune_wasm_split)))]
    { (split::eager_module().browse_key)(s, ev, tx) }
    #[cfg(all(target_arch = "wasm32", rune_wasm_split))]
    match split::ready_module(s) {
        Some(m) if !split::actions::has_pending_browse(s) => (m.browse_key)(s, ev, tx),
        _ => {
            if matches!(s.kernel.slots.get(&crate::projects::HOME_STATE).browser, Browser::Closed) {
                return false;
            }
            if s.settings_open() || s.dock_shown() {
                if split::actions::has_pending_browse(s) {
                    split::actions::sync_overlay_escape(s, OVERLAY_ID);
                }
                return false;
            }
            if ev.key == Key::Escape {
                close(s, tx);
                return true;
            }
            split::actions::browse_pending_key(ev, tx)
        }
    }
}

pub(crate) fn key_impl(s: &mut App, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(selected) = selected_index(s) else {
        return false;
    };
    if ev.key == Key::Escape {
        close_impl(s, tx);
        return true;
    }
    let step_dir = match ev.key {
        Key::Down => Some(true),
        Key::Up => Some(false),
        Key::Text(ref c) if ev.mods.ctrl && !ev.mods.alt && !ev.mods.cmd && c == "n" => Some(true),
        Key::Text(ref c) if ev.mods.ctrl && !ev.mods.alt && !ev.mods.cmd && c == "p" => Some(false),
        _ => None,
    };
    if let Some(forward) = step_dir {
        let next = step_row(s, selected, forward).map(|(next, row)| {
            tx.instant();
            row.with_key(|k| tx.scroll_into_view_in(SCROLL_KEY, k));
            next
        });
        if let Some(next) = next {
            match &mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser {
                Browser::Projects { selected, .. } | Browser::History { selected, .. } => *selected = next,
                Browser::Closed => {}
            }
        }
        return true;
    }
    if ev.key == Key::Enter {
        let chosen = pick_row(s, selected).map(BrowseRow::to_activated);
        if let Some(chosen) = chosen {
            activate_row(s, chosen, tx);
        }
        return true;
    }
    false
}

fn option(p: &Pal, key: &str, label: &str, active: bool) -> El {
    let mut r = row()
        .key(key)
        .role("option")
        .label(label)
        .focus_selected(active)
        .w_full()
        .h(ROW_H)
        .px(8.0)
        .center_y()
        .radius(6.0)
        .hover(if active { rune::Color::TRANSPARENT } else { p.hover })
        .child(text(label).font(UI).color(p.text).truncate());
    if active {
        r = r.fill(p.hover);
    }
    r
}

fn row_el(p: &Pal, item: BrowseRow<'_>, key: &str, active: bool) -> El {
    match item {
        BrowseRow::Project { server, project } => {
            let (server, owned_project) = (server.clone(), project.clone());
            option(p, key, &project.name, active)
                .on_press(move |s: &mut App, tx: &mut Tx| history_impl(s, &server, &owned_project, tx))
        }
        BrowseRow::Back => option(p, key, t!("project.browse.back"), active).on_press(open_impl),
        BrowseRow::NewSession { server, directory } => {
            let (server, directory) = (server.clone(), directory.to_owned());
            option(p, key, t!("project.browse.newSession"), active).on_press(move |s: &mut App, tx: &mut Tx| {
                dismiss(s, false, tx);
                runtime::switch(s, &server);
                s.new_session_in(&directory, tx);
            })
        }
        BrowseRow::Session { server, id, title, hit } => {
            let title = opencode_ui::style::single_line_title(title, t!("rune.session.untitled"));
            let item = if let Some(hit) = hit {
                let item = col().key(key).role("option").label(title.as_ref())
                    .description(hit.snippet.text.clone()).focus_selected(active)
                    .w_full().h(MATCH_H).px(8.0).justify_center().gap(3.0).radius(6.0).hover(p.hover)
                    .child(text(title.into_owned()).font(UI).color(p.text).truncate())
                    .child(crate::switcher::snippet_line_parts(p, hit.kind, &hit.snippet, hit.more));
                if active { item.fill(p.hover) } else { item }
            } else {
                option(p, key, &title, active)
            };
            let (server, id) = (server.clone(), id.to_owned());
            item.on_press(move |s: &mut App, tx: &mut Tx| {
                activate_row(s, ActivatedRow::Session { server: server.clone(), id: id.clone() }, tx)
            })
        }
    }
}

pub(crate) fn view(s: &App, p: &Pal, cx: &rune::Cx<App>) -> Vec<El> {
    #[cfg(not(all(target_arch = "wasm32", rune_wasm_split)))]
    { (split::eager_module().browse_view)(s, p, cx) }
    #[cfg(all(target_arch = "wasm32", rune_wasm_split))]
    match split::lazy::ready_tracked(s) {
        Some(m) if !split::actions::has_pending_browse(s) => (m.browse_view)(s, p, cx),
        _ => {
            if matches!(s.kernel.slots.get(&crate::projects::HOME_STATE).browser, Browser::Closed) {
                Vec::new()
            } else {
                split::actions::pending_browse_view(s, p, cx)
            }
        }
    }
}

pub(crate) fn view_impl(s: &App, p: &Pal, cx: &rune::Cx<App>) -> Vec<El> {
    let home = s.kernel.slots.get(&crate::projects::HOME_STATE);
    let (edit, title, hint, selected) = match &home.browser {
        Browser::Closed => return vec![],
        Browser::Projects { search, selected, .. } => (search, t!("project.browse.title").to_owned(), t!("session.new.project.search").to_owned(), *selected),
        Browser::History { search, project, selected, .. } => {
            (search, t!("home.sessions.search.placeholder.scoped", scope = &project.name), t!("home.sessions.search.placeholder").to_owned(), *selected)
        }
    };
    let kit = &crate::palette::kit(p);
    let collected = collect_items(s);
    let win = widgets::dialog_window(cx, s.effective_zoom());
    let max_vp_h = (widgets::DialogSize::Normal.max_height(win[1], true) - CARD_CHROME_H).max(0.0);
    let scroll_h = collected.content_h.min(max_vp_h);
    let window = (collected.row_count > WINDOW_THRESHOLD)
        .then(|| ViewportWindow::read(SCROLL_KEY, LIST_KEY, scroll_h).clamped(collected.content_h, scroll_h));
    let active_index = (collected.row_count > 0).then(|| selected.min(collected.row_count - 1));
    let mut active_key: Option<String> = None;
    let mut list = col().key(LIST_KEY).w_full().gap(ROW_GAP).role("listbox");
    let mut y = 0.0_f32;
    let mut row_idx = 0usize;
    let mut skipped: Option<(usize, f32)> = None;
    let flush_skipped = |list: El, skipped: &mut Option<(usize, f32)>| -> El {
        let Some((first, spacer_h)) = skipped.take() else { return list };
        let mut key_buf = [0u8; 32];
        list.child(
            el().key(format_index_key(b"browse-gap-", first, &mut key_buf))
                .w_full()
                .h(spacer_h)
                .transition(rune::Transition::none()),
        )
    };
    for (item_idx, item) in collected.items.into_iter().enumerate() {
        if item_idx > 0 {
            y += ROW_GAP;
        }
        match item {
            BrowseItem::Header(label) => {
                list = flush_skipped(list, &mut skipped);
                let mut key_buf = [0u8; 32];
                list = list.child(text(label).key(format_index_key(b"browse-header-", item_idx, &mut key_buf)).font(UI_SMALL).color(p.muted));
                y += HEADER_H;
            }
            BrowseItem::Row(row_item) => {
                let is_active = active_index == Some(row_idx);
                let height = row_item.height();
                if is_active || window.is_none_or(|w| w.contains(y, height)) {
                    list = flush_skipped(list, &mut skipped);
                    let row_node = row_item.with_key(|row_key| {
                        if is_active {
                            active_key = Some(row_key.to_owned());
                        }
                        row_el(p, row_item, row_key, is_active)
                    });
                    list = list.child(row_node);
                } else if let Some((_, spacer_h)) = &mut skipped {
                    *spacer_h += ROW_GAP + height;
                } else {
                    skipped = Some((item_idx, height));
                }
                y += height;
                row_idx += 1;
            }
        }
    }
    list = flush_skipped(list, &mut skipped);
    let field = TextInput::new(edit)
        .width(None)
        .placeholder(hint.clone())
        .label(hint.clone())
        .selection_style(p.field_selection)
        .active_descendant(active_key)
        .on_edit_opt(|s: &mut App| match &mut s.kernel.slots.get_mut(&crate::projects::HOME_STATE).browser {
            Browser::Projects { search, .. } | Browser::History { search, .. } => Some(search),
            Browser::Closed => None,
        })
        .on_change(query_changed)
        .on_key(key_impl)
        .build(kit)
        .key("browse-query");
    let mut viewport = col().w_full().min_h(0.0).shrink().clip_soft(0.0);
    if window.is_some() {
        // Opt out of GPU pose-only scroll so `window_layout_with` wakes on band crossings.
        viewport = viewport.on_scroll_offset(|_| {});
    }
    let scroll = session_view::scroller::scroller(SCROLL_KEY).build::<App>(p, viewport, list.label(hint));
    let card = widgets::dialog_card(p, widgets::DialogKind::Form).label(title.clone()).padding(16.0).gap(10.0)
        .modal_tx(true, close_impl)
        .child(text(title).font(UI_MED).color(p.text).truncate()).child(field).child(scroll);
    let card = if let Browser::History { matches, .. } = &home.browser && collected.row_count == 0 {
        let message = match matches {
            HistoryMatches::Loading(_) => t!("common.loading").to_owned(),
            HistoryMatches::Failed => t!("project.browse.partial").to_owned(),
            _ => t!("home.sessions.search.noResults", query = edit.text.trim()),
        };
        card.child(text(message).role("status").font(UI).color(p.muted).truncate())
    } else { card };
    widgets::sized_modal("browse-projects", p, widgets::DialogSize::Normal, widgets::Fit::Anchored, win, card)
}

