use opencode_kit::client::Prompt;
use opencode_kit::model::{Message, QuickReply, SessionOutcome, Transcript};
use opencode_ui::focus::FocusExt;
use opencode_ui::palette::Pal;
use opencode_ui::style::{UI_MED, UI_SMALL};
use rune::{Direction, El, Tracked, Tx, col, row, text};
use session_view::TimelineHost;
use session_view::run_state::SessionRunState;

use crate::pickers::PickerHost as _;
use crate::{App, Source};

impl App {
    // These inputs can change without a new transcript or a change in run state.
    pub(crate) fn quick_reply_enabled(&self, session: &str) -> bool {
        let Some(info) = self.session_untracked(session) else { return false };
        if info.outcome != SessionOutcome::Succeeded || info.parent.is_some() || info.has_revert() {
            return false;
        }
        // A restored preview can still show the previous answer while the real page loads.
        if let Source::Live { allow_send, .. } = Tracked::untracked(&self.source)
            && (!allow_send || !Tracked::untracked(&self.pages).sync.live(session))
        {
            return false;
        }
        let server = self.checkout.active_untracked();
        Tracked::untracked(&self.fixture_run.stage).is_none()
            && !self.kernel.slots.untracked(&crate::rewind::REWIND).busy_on(server.as_str(), session)
    }

    fn quick_replies(&self, t: &Transcript) -> Vec<QuickReply> {
        let session = &t.session;
        if !self.quick_reply_enabled(session) {
            return Vec::new();
        }
        let choices = t.quick_replies();
        if choices.is_empty()
            || self.run_state(session) != SessionRunState::Idle
            || self.session_waiting(session).is_some()
            || Tracked::untracked(&self.inboxes).get(session).is_some_and(|inbox| !inbox.is_empty())
            || Tracked::untracked(&self.unsent).has_unresolved_for_session(session)
            || self.working_state().settling_row_key(session).is_some()
            || t.latest_copy_message(None, false).is_some_and(|i| self.line_hold().is_draining(session, t.messages[i].id()))
        {
            return Vec::new();
        }
        choices
    }

    pub(crate) fn quick_reply_buttons(&self, p: &Pal, t: &Transcript) -> Option<El> {
        let replies = self.quick_replies(t);
        if replies.is_empty() || crate::location_missing::replaces_composer(self) {
            return None;
        }
        let mut group = col().pt(8.0).gap(8.0);
        // Keep one-line choices together. Longer prompts wrap inside their own button.
        for choices in replies.chunk_by(|a, b| (a.label == a.prompt) == (b.label == b.prompt)) {
            let mut line = row().w_full().flex_wrap().items_start().gap(8.0);
            for choice in choices {
                let session = t.session.clone();
                let server = self.checkout.active_untracked().clone();
                let detailed = choice.prompt != choice.label;
                let label = if detailed { format!("{}: {}", choice.label, choice.prompt) } else { choice.label.clone() };
                let key = format!("quick-reply-{}", choice.id);
                let button = col().key(&*key).role("button").label(label).focusable(true).focus_default(p)
                    .max_w_frac(1.0).min_w(0.0).gap(3.0).px(12.0).py(8.0).radius(12.0)
                    .fill(p.accent.alpha(0.09)).hover(p.accent.alpha(0.15)).press(p.accent.alpha(0.22))
                    .child(text(&*choice.label).font(UI_MED).color(p.accent).dir(Direction::Auto).wrap().wrap_anywhere())
                    .children(detailed.then(|| text(&*choice.prompt).font(UI_SMALL).color(p.muted).dir(Direction::Auto).wrap().wrap_anywhere()));
                let reply = choice.clone();
                line = line.child(button.on_press(move |s: &mut App, tx: &mut Tx| {
                    if s.checkout.active_untracked() == &server {
                        s.submit_quick_reply(&session, &reply, &key, tx);
                    }
                }));
            }
            group = group.child(line);
        }
        Some(group)
    }

    fn submit_quick_reply(&mut self, session: &str, reply: &QuickReply, key: &str, tx: &mut Tx) {
        // Recheck the exact choice on activation. A click can outlive the displayed answer.
        if self.active_session_id() != Some(session)
            || self.opening.is_some()
            || !self.has_composer()
            || crate::location_missing::replaces_composer(self)
            || !self.transcript(session).is_some_and(|t| self.quick_replies(t).contains(reply))
        {
            return;
        }
        if self.live() && !self.require_prompt_model() {
            return;
        }
        // Send literal text even when the editor holds a shell command, mentions or attachments.
        crate::free_limit::on_send(self);
        let (agent, model) = self.picked_choice();
        let prompt = Prompt {
            id: Some(reply.id.clone()),
            text: reply.prompt.clone(),
            agent,
            model,
            ..Default::default()
        };
        let local = match &*self.source {
            Source::Fixture => self.fixture_prompt(session, &prompt),
            Source::Live { .. } => {
                #[cfg(not(target_arch = "wasm32"))]
                crate::surfaces::browser::rpc::person_came(self, session);
                self.note_pick(&reply.id, &prompt);
                let entry = crate::prompt_history::Entry { text: reply.prompt.clone(), pills: Vec::new() };
                let sent = crate::send_failed::Sent::new(session, &reply.id, entry, Vec::new(), Vec::new(), false).with_prompt(&prompt);
                if !self.enqueue_prompt(sent, self.send_write(session, prompt)) {
                    return;
                }
                reply.id.clone()
            }
        };
        let message = Message::User { id: local, text: reply.prompt.clone().into() };
        if crate::auto_focus_composer(tx) {
            self.focus_composer(tx);
        }
        self.echo_idle(session, message, false, !self.settings.scroll_to_bottom_on_submit, key, tx);
    }
}
