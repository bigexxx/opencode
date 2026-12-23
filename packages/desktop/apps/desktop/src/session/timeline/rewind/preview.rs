//! Preview the working copy before the existing rewind machine changes the draft or stops a run.
use std::time::Duration;

use opencode_code_view::data::{ReviewFileMeta, parse_diff_list};
use opencode_code_view::{DiffDocState, DiffViewer, ExpandMode, PreparedDiffDoc};
use opencode_i18n::t;
use opencode_kernel::{KernelBuilder, OverlayRegistration, Slot};
use opencode_ui::dialog::TITLE;
use opencode_ui::palette::kit;
use opencode_ui::widgets::{BODY, DialogKind, DialogSize, Fit, button, dialog_card, dialog_window, sized_modal};
use opencode_kit::async_task::AsyncLatest;
use rune::{Cx, El, Key, Tx, col, row, spacer, text};
use rune_kit::ButtonVariant;
use rune_kit::diff::DiffMode;

use opencode_feature_history::rewind::{RewindHost, confirm_rewind};
use crate::{App, Source};

static PREVIEW: Slot<Preview> = Slot::new();

#[derive(Default)]
struct Preview {
    state: State,
    doc: DiffDocState,
}

#[derive(Clone)]
struct Target {
    server: String,
    session: String,
    message: String,
    files: bool,
}

impl Target {
    fn current(&self, app: &App) -> bool {
        app.rewind_server() == self.server && app.active_session_id() == Some(self.session.as_str())
    }
}

#[derive(Default)]
enum State {
    #[default]
    Closed,
    Loading(Target, AsyncLatest<Option<Changes>>),
    Ready(Target, Vec<ReviewFileMeta>),
    Failed(Target),
}

struct Changes {
    doc: PreparedDiffDoc,
    meta: Vec<ReviewFileMeta>,
}

enum Event {
    Load(Target, AsyncLatest<Option<Changes>>),
    Loaded(Option<Changes>),
    Close,
    Confirm,
}

fn step(preview: &mut Preview, event: Event) -> Option<Target> {
    preview.state = match (std::mem::take(&mut preview.state), event) {
        (_, Event::Load(target, worker)) => {
            preview.doc = DiffDocState::default();
            State::Loading(target, worker)
        }
        (State::Loading(target, _), Event::Loaded(Some(changes))) => {
            preview.doc = changes.doc.into_state();
            State::Ready(target, changes.meta)
        }
        (State::Loading(target, _), Event::Loaded(None)) => State::Failed(target),
        (_, Event::Close) => {
            preview.doc = DiffDocState::default();
            State::Closed
        }
        (State::Ready(target, _) | State::Failed(target), Event::Confirm) => {
            preview.doc = DiffDocState::default();
            return Some(target);
        }
        (other, _) => other,
    };
    None
}

pub(super) fn open(app: &mut App, session: &str, message: &str, tx: &mut Tx) -> bool {
    if !matches!(&*app.source, Source::Live { .. }) { return false; }
    let target = Target { server: app.rewind_server().to_owned(), session: session.to_owned(), message: message.to_owned(), files: true };
    load(app, target, tx);
    true
}

fn load(app: &mut App, target: Target, tx: &mut Tx) {
    let Source::Live { server, .. } = &*app.source else { return };
    if !target.current(app) { return; }
    let server = server.clone();
    // Replacing the worker also discards late results from a different choice.
    let worker = app.launch.inbox_wake.clone().map_or_else(AsyncLatest::default, AsyncLatest::new);
    let path = format!("/api/experimental/session/{}/revert/preview?messageID={}&files={}&context=3",
        target.session, target.message, target.files);
    worker.request(path, move |path| async move {
        let response = server.get_within(&path, Duration::from_secs(30)).await.ok()?;
        let count = response["data"].as_array()?.len();
        let (files, meta) = parse_diff_list(&response);
        if files.len() != count { return None; }
        let doc = DiffDocState::prepared(files, DiffMode::Unified, ExpandMode::Collapse, None, None);
        Some(Changes { doc, meta })
    });
    step(app.kernel.slots.get_mut(&PREVIEW), Event::Load(target, worker));
    tx.animated();
}

fn close(app: &mut App, tx: &mut Tx) {
    step(app.kernel.slots.get_mut(&PREVIEW), Event::Close);
    tx.animated();
}

fn confirm(app: &mut App, tx: &mut Tx) {
    if let Some(target) = step(app.kernel.slots.get_mut(&PREVIEW), Event::Confirm)
        && target.current(app)
    {
        tx.animated();
        confirm_rewind(app, &target.session, &target.message, target.files);
    }
}

fn render(app: &App, cx: &mut Cx<App>) -> Vec<El> {
    let state = &app.kernel.slots.get(&PREVIEW).state;
    let target = match state {
        State::Closed => return vec![],
        State::Loading(t, _) | State::Ready(t, _) | State::Failed(t) => t,
    };
    let p = &crate::palette::pal(app.dark(cx));
    let k = &kit(p);
    let mode = |files, key: &'static str, label: &'static str| {
        let selected = target.files == files;
        let next = Target { files, ..target.clone() };
        button(label, if selected { ButtonVariant::Contrast } else { ButtonVariant::Neutral })
            .pressed(selected)
            .on_press(move |s: &mut App, tx: &mut Tx| {
                if !selected { load(s, next.clone(), tx); }
            }).build(k).key(key)
    };
    let choices = row().w_full().flex_wrap().gap(8.0)
        .child(mode(true, "rewind-files", t!("ui.message.revertFiles")))
        .child(mode(false, "rewind-chat", t!("ui.message.revertChat")));
    let notice = |label: &'static str| text(label).font(BODY).color(p.muted).wrap_anywhere().w_full();
    let mut body = col().w_full().min_h(0.0).grow(1.0).gap(8.0);
    body = match state {
        State::Closed => return vec![],
        State::Loading(..) => body.child(notice(t!("common.loading"))),
        State::Failed(t) => {
            let retry = t.clone();
            body.child(notice(t!("ui.message.revertUnavailable")))
                .child(button(t!("common.retry"), ButtonVariant::Neutral)
                    .on_press(move |s: &mut App, tx: &mut Tx| load(s, retry.clone(), tx)).build(k).key("rewind-retry"))
        }
        State::Ready(_, meta) if meta.is_empty() => body.child(notice(t!("ui.message.revertEmpty"))),
        State::Ready(_, _) => {
            if !target.files {
                body = body.child(notice(t!("ui.message.revertPreviousFiles")));
            }
            let viewer = DiffViewer::new("rewind-list",
                |s: &App| &s.kernel.slots.get(&PREVIEW).doc,
                |s: &mut App| &mut s.kernel.slots.get_mut(&PREVIEW).doc)
                .file_counts(|s, index, file| {
                    if let State::Ready(_, meta) = &s.kernel.slots.get(&PREVIEW).state
                        && let Some(m) = meta.get(index) {
                        return (m.additions as usize, m.deletions as usize);
                    }
                    (file.additions(), file.deletions())
                }).build(app, p);
            body.child(viewer.grow(1.0).min_h(0.0).w_full())
        }
    };
    let actions = row().w_full().gap(8.0)
        .child(button(t!("common.cancel"), ButtonVariant::Neutral)
            .on_press(close).build(k).key("rewind-cancel").autofocus())
        .child(spacer())
        .child(button(t!("ui.common.confirm"), ButtonVariant::Contrast)
            .disabled(matches!(state, State::Loading(..))).on_press(confirm).build(k).key("rewind-confirm"));
    let title = t!("ui.message.revertMessage");
    let card = dialog_card(p, DialogKind::Form).key("rewind-preview").role("dialog").label(title)
        .modal_tx(true, close)
        .child(col().padding(16.0).gap(16.0).w_full().grow(1.0).min_h(0.0)
            .child(text(title).font(TITLE).color(p.text))
            .child(choices)
            .child(body)
            .child(actions));
    sized_modal("rewind", p, DialogSize::Large, Fit::Fixed, dialog_window(cx, app.effective_zoom()), card)
}

pub(crate) fn register(builder: &mut KernelBuilder<App>) {
    builder.register_slot(&PREVIEW);
    builder.register_overlay(OverlayRegistration::<App>::new("history.rewind-preview")
        .with_render(crate::overlays::layer::DIALOG, render)
        .with_key_in(crate::overlays::key_band::MID, |app, ev, tx| {
            if ev.key != Key::Escape || matches!(app.kernel.slots.get(&PREVIEW).state, State::Closed) { return false; }
            close(app, tx);
            true
        })
        .with_dismiss(|app, tx| {
            if !matches!(app.kernel.slots.get(&PREVIEW).state, State::Closed) { close(app, tx); }
        }));
    builder.schedule(crate::tick::stage::INGEST_STREAM, "history.preview", |app, _, tx| {
        let event = match &app.kernel.slots.get(&PREVIEW).state {
            State::Loading(target, _) | State::Ready(target, _) | State::Failed(target) if !target.current(app) => Event::Close,
            State::Loading(_, worker) => match worker.take() {
                Some(result) => Event::Loaded(result),
                None => {
                    tx.wake_after(Duration::from_millis(100));
                    return false;
                }
            },
            _ => return false,
        };
        step(app.kernel.slots.get_mut(&PREVIEW), event);
        true
    }).after("history.rewind");
}
