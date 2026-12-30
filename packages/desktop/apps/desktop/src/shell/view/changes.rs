//! One working-tree summary for the visible conversation, independent of Review's
//! selected comparison and its grouping of untracked directories.

use opencode_i18n::{plural, t};
use opencode_kit::async_task::AsyncLatest;
use opencode_kit::model::SessionInfo;
use opencode_kit::project::VCS_TIMEOUT;
use opencode_kit::servers::ServerKey;
use opencode_ui::focus::FocusExt;
use rune::{Direction, El, TextStyle, Tracked, Tx, WakeKey, icon, row};
use rune_theme_opencode::icons as ic;

use super::location::TRIGGER;
use super::location_card::{parse_status_bytes, reshow};
use crate::palette::Pal;
use crate::review::{ChangeMode, ReviewHost};
use crate::{App, Route};

const REFRESH: f64 = 5.0;
const WAKE: WakeKey = WakeKey::new(0x7663_735f_7374_6174); // vcs_stat
type Totals = (usize, u32, u32);

pub(super) struct Watch {
    pub(super) server: ServerKey,
    pub(super) dir: String,
    worker: AsyncLatest<Option<Totals>>,
}

impl Watch {
    pub(super) fn matches(&self, server: &ServerKey, dir: &str) -> bool {
        &self.server == server && self.dir == dir
    }
}

#[derive(Default)]
pub(super) enum Changes {
    #[default]
    Closed,
    Reading(Box<Watch>, Option<Totals>),
    Ready(Box<Watch>, Totals, f64),
    Failed(Box<Watch>, f64),
}

enum Event {
    Start(Box<Watch>),
    Due,
    Received(Option<Totals>, f64),
    Close,
}

enum Effect {
    Fetch,
    Wait { due: f64, previous: Option<Totals>, next: Option<Totals> },
    None,
}

impl Changes {
    pub(super) fn watch(&self) -> Option<&Watch> {
        match self {
            Self::Closed => None,
            Self::Reading(w, _) | Self::Ready(w, ..) | Self::Failed(w, _) => Some(w),
        }
    }

    pub(super) fn totals(&self, server: &ServerKey, dir: &str) -> Option<Totals> {
        self.watch().filter(|w| w.matches(server, dir))?;
        self.last()
    }

    fn last(&self) -> Option<Totals> {
        match self {
            Self::Reading(_, Some(t)) | Self::Ready(_, t, _) => Some(*t),
            _ => None,
        }
    }

    pub(super) fn close(&mut self) {
        if let Self::Reading(w, _) = self {
            w.worker.cancel();
        }
        self.step(Event::Close);
    }

    fn step(&mut self, event: Event) -> Effect {
        let (next, effect) = match (std::mem::take(self), event) {
            (_, Event::Close) => (Self::Closed, Effect::None),
            (_, Event::Start(w)) => (Self::Reading(w, None), Effect::Fetch),
            (Self::Ready(w, t, _), Event::Due) => (Self::Reading(w, Some(t)), Effect::Fetch),
            (Self::Failed(w, _), Event::Due) => (Self::Reading(w, None), Effect::Fetch),
            (Self::Reading(w, previous), Event::Received(result, now)) => {
                let due = now + REFRESH;
                let state = match result {
                    Some(t) => Self::Ready(w, t, due),
                    None => Self::Failed(w, due),
                };
                (state, Effect::Wait { due, previous, next: result })
            }
            (state, _) => (state, Effect::None),
        };
        *self = next;
        effect
    }
}

pub(crate) fn next_due(s: &App) -> f64 {
    match &Tracked::untracked(&s.location).changes {
        Changes::Ready(_, _, due) | Changes::Failed(_, due) => *due,
        _ => f64::INFINITY,
    }
}

fn directory<'a>(s: &'a App, info: &'a SessionInfo) -> &'a str {
    Tracked::untracked(&s.queue.starts).directory(&info.id).unwrap_or(&info.directory)
}

fn visible_folder<'a>(s: &'a App, tx: &Tx) -> Option<(&'a ServerKey, &'a str)> {
    let Route::Session { server, id } = Tracked::untracked(&s.route) else { return None };
    let active = s.checkout.active_untracked();
    if !tx.window_visible() || !s.live()
        || !crate::servers::runtime::same_peer_key(server, active)
        || !super::session_timeline_visible(s)
        || crate::session::meta::open::is_side_effects_armed(s, active, id)
        || crate::location_missing::replaces_composer(s)
    {
        return None;
    }
    let info = s.session_untracked(id)?;
    let dir = directory(s, info);
    (!dir.is_empty() && !opencode_kit::path::is_scratch(dir)).then_some((active, dir))
}

pub(crate) fn poll(s: &mut App, now: f64, tx: &mut Tx) -> bool {
    let current = &Tracked::untracked(&s.location).changes;
    let Some((server, dir)) = visible_folder(s, tx) else {
        if !matches!(current, Changes::Closed) {
            let shown = current.last().is_some_and(|(files, ..)| files > 0);
            s.location.changes.close();
            tx.cancel_wake(WAKE);
            return shown && !super::invalidate_session_header(s, tx);
        }
        return false;
    };
    let event = match current {
        _ if !current.watch().is_some_and(|w| w.matches(server, dir)) => {
            let worker = s.launch.inbox_wake.clone().map_or_else(AsyncLatest::default, AsyncLatest::new);
            Event::Start(Box::new(Watch { server: server.clone(), dir: dir.to_owned(), worker }))
        }
        Changes::Reading(w, _) => {
            let Some(answer) = w.worker.take() else { return false };
            Event::Received(answer, now)
        }
        Changes::Ready(_, _, due) | Changes::Failed(_, due) if now >= *due => Event::Due,
        _ => return false,
    };
    if matches!(event, Event::Start(_)) {
        s.location.changes.close();
        tx.cancel_wake(WAKE);
    }
    match s.location.changes.step(event) {
        Effect::Fetch => {
            let Some(w) = s.location.changes.watch() else { return false };
            let Some(server) = s.live_server_cloned() else { return false };
            let root = crate::message_nav::displayed_session_id(s).and_then(|sid| s.git_worktree(sid));
            let path = format!("/api/vcs/status?location%5Bdirectory%5D={}",
                crate::switcher::encode(root.as_deref().unwrap_or(&w.dir)));
            w.worker.request(path, move |path| async move {
                server.get_json_within_with(&path, VCS_TIMEOUT, parse_status_bytes).await.ok().flatten()
            });
            false
        }
        Effect::Wait { due, previous, next } => {
            tx.wake_at_key(WAKE, due);
            if s.popup.open_at(TRIGGER) && (previous.is_none() || previous != next) {
                let server = s.checkout.active_untracked().clone();
                reshow(s, &server, tx);
                return true;
            }
            let dirty = |t: &Totals| t.0 > 0;
            previous.filter(dirty) != next.filter(dirty) && !super::invalidate_session_header(s, tx)
        }
        Effect::None => false,
    }
}

pub(crate) fn counts(s: &App, info: &SessionInfo) -> Option<Totals> {
    Tracked::untracked(&s.location).changes.totals(s.checkout.active_untracked(), directory(s, info))
        .filter(|t| t.0 > 0)
}

pub(super) fn open_review(s: &mut App, sid: &str, tx: &mut Tx) {
    s.open_review_for_session(sid, Some(ChangeMode::Git), None, None, None, tx);
}

pub(crate) fn button(s: &App, p: &Pal, info: &SessionInfo, compact: bool) -> Option<El> {
    let (files, added, removed) = counts(s, info)?;
    let label = format!("{} · {} · \u{2066}+{added} −{removed}\u{2069}",
        t!("ui.sessionReview.title.git"), plural!("plugin.review.menu.count", files));
    let font = TextStyle::new(13.0, 530.0).lh(16.0).features("\"tnum\"");
    let number = |value: String, color| {
        rune::text(value).dir(Direction::Ltr).font(font).color(color).nowrap().a11y_hidden()
    };
    let badge = row().key("header-git-changes").h(28.0).px(6.0).gap(5.0).center_y().radius(6.0)
        .help(&label)
        .child(icon(&ic::REVIEW, 16.0).color(p.icon_muted).a11y_hidden())
        .child(number(files.to_string(), p.text))
        .children((!compact && (added > 0 || removed > 0)).then(|| {
            row().dir(Direction::Ltr).gap(5.0).center_y()
                .child(number(format!("+{added}"), p.diff_add))
                .child(number(format!("−{removed}"), p.diff_del))
        }));
    if !Tracked::untracked(&s.plugins).plugin_available("review") {
        return Some(badge.role("status").label(label));
    }
    let sid = info.id.clone();
    Some(badge.role("button").label(format!("{label} · {}", t!("plugin.review.command.open")))
        .hover(p.hover).press(p.pressed).focus_default(p)
        .on_press(move |s: &mut App, tx: &mut Tx| open_review(s, &sid, tx)))
}
