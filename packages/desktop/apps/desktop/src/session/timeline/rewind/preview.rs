//! Preview the working copy before the existing rewind machine changes the draft or stops a run.
use std::time::Duration;

use opencode_i18n::t;
use opencode_kernel::{KernelBuilder, OverlayRegistration, Slot};
use opencode_ui::dialog::TITLE;
use opencode_ui::palette::kit;
use opencode_ui::widgets::{BODY, DialogKind, DialogSize, Fit, button, dialog_card, dialog_window, sized_modal};
use opencode_kit::async_task::AsyncLatest;
use rune::{Cx, El, Key, ScrollSpec, Tx, col, row, spacer, text};
use rune_kit::ButtonVariant;

use opencode_feature_history::rewind::{RewindHost, confirm_rewind};
use crate::{App, Source};

static PREVIEW: Slot<State> = Slot::new();

#[derive(Clone)]
struct Target {
    server: String,
    session: String,
    message: String,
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
    Loading(Target, AsyncLatest<Option<Vec<String>>>),
    Ready(Target, Option<Vec<String>>),
}

enum Event {
    Open(Target, AsyncLatest<Option<Vec<String>>>),
    Loaded(Option<Vec<String>>),
    Close,
    Choose(bool),
}

fn step(state: &mut State, event: Event) -> Option<(Target, bool)> {
    *state = match (std::mem::take(state), event) {
        (_, Event::Open(target, worker)) => State::Loading(target, worker),
        (State::Loading(target, _), Event::Loaded(files)) => State::Ready(target, files),
        (_, Event::Close) => State::Closed,
        (State::Ready(target, _), Event::Choose(files)) => return Some((target, files)),
        (other, _) => other,
    };
    None
}

pub(super) fn open(app: &mut App, session: &str, message: &str, tx: &mut Tx) -> bool {
    let Source::Live { server, .. } = &*app.source else { return false };
    let server = server.clone();
    let target = Target { server: app.rewind_server().to_owned(), session: session.to_owned(), message: message.to_owned() };
    let worker = app.launch.inbox_wake.clone().map_or_else(AsyncLatest::default, AsyncLatest::new);
    worker.request(format!("/api/experimental/session/{session}/revert/preview?messageID={message}&context=0"), move |path| async move {
        let response = server.get_within(&path, Duration::from_secs(15)).await.ok()?;
        let changes = response["data"].as_array()?;
        let mut files: Vec<String> = changes.iter().take(200).filter_map(|change| {
            let file = change["file"].as_str()?;
            let added = change["additions"].as_u64().unwrap_or_default();
            let removed = change["deletions"].as_u64().unwrap_or_default();
            Some(format!("+{added} −{removed}   {}", file.chars().take(512).collect::<String>()))
        }).collect();
        if changes.len() > files.len() {
            files.push(format!("… +{}", changes.len() - files.len()));
        }
        Some(files)
    });
    step(app.kernel.slots.get_mut(&PREVIEW), Event::Open(target, worker));
    tx.animated();
    true
}

fn close(app: &mut App, tx: &mut Tx) {
    step(app.kernel.slots.get_mut(&PREVIEW), Event::Close);
    tx.animated();
}

fn choose(app: &mut App, files: bool, tx: &mut Tx) {
    if let Some((target, files)) = step(app.kernel.slots.get_mut(&PREVIEW), Event::Choose(files))
        && target.current(app)
    {
        tx.animated();
        confirm_rewind(app, &target.session, &target.message, files);
    }
}

fn render(app: &App, cx: &mut Cx<App>) -> Vec<El> {
    let state = app.kernel.slots.get(&PREVIEW);
    let lines = match state {
        State::Closed => return vec![],
        State::Loading(..) => vec![t!("common.loading").to_owned()],
        State::Ready(_, None) => vec![t!("ui.message.revertUnavailable").to_owned()],
        State::Ready(_, Some(files)) if files.is_empty() => vec![t!("ui.message.revertEmpty").to_owned()],
        State::Ready(_, Some(files)) => files.clone(),
    };
    let p = &crate::palette::pal(app.dark(cx));
    let k = &kit(p);
    let cancel = button(t!("common.cancel"), ButtonVariant::Neutral)
        .on_press(close).build(k).key("rewind-cancel").autofocus();
    let mut actions = row().w_full().gap(8.0).child(cancel).child(spacer());
    if matches!(state, State::Ready(..)) {
        actions = actions.child(button(t!("ui.message.revertChat"), ButtonVariant::Neutral)
            .on_press(|s: &mut App, tx: &mut Tx| choose(s, false, tx)).build(k).key("rewind-chat"));
        if !matches!(state, State::Ready(_, Some(files)) if files.is_empty()) {
            actions = actions.child(button(t!("ui.message.revertFiles"), ButtonVariant::Contrast)
                .on_press(|s: &mut App, tx: &mut Tx| choose(s, true, tx)).build(k).key("rewind-files"));
        }
    }
    let title = t!("ui.message.revertMessage");
    let card = dialog_card(p, DialogKind::Form).key("rewind-preview").role("dialog").label(title)
        .modal_tx(true, close)
        .child(col().padding(16.0).gap(16.0).w_full().min_h(0.0)
            .child(text(title).font(TITLE).color(p.text))
            .child(col().key("rewind-list").w_full().min_h(0.0).scroll(ScrollSpec { stick_bottom: false })
                .children(lines.into_iter().map(|line| text(line).font(BODY).color(p.muted).wrap_anywhere().w_full())))
            .child(actions));
    sized_modal("rewind", p, DialogSize::Large, Fit::Content, dialog_window(cx, app.effective_zoom()), card)
}

pub(crate) fn register(builder: &mut KernelBuilder<App>) {
    builder.register_slot(&PREVIEW);
    builder.register_overlay(OverlayRegistration::<App>::new("history.rewind-preview")
        .with_render(crate::overlays::layer::DIALOG, render)
        .with_key_in(crate::overlays::key_band::MID, |app, ev, tx| {
            if ev.key != Key::Escape || matches!(app.kernel.slots.get(&PREVIEW), State::Closed) { return false; }
            close(app, tx);
            true
        })
        .with_dismiss(|app, tx| {
            if !matches!(app.kernel.slots.get(&PREVIEW), State::Closed) { close(app, tx); }
        }));
    builder.schedule(crate::tick::stage::INGEST_STREAM, "history.preview", |app, _, tx| {
        let event = match app.kernel.slots.get(&PREVIEW) {
            State::Loading(target, _) | State::Ready(target, _) if !target.current(app) => Event::Close,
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
