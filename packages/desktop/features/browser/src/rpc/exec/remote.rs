//! Relay controls one existing browser tab. Input consumes a screenshot and never
//! resolves element references or executes page code.
use std::collections::VecDeque;
use std::time::Duration;

use browser_pane::tools::keys::parse_key_chord;
use opencode_kit::browser_rpc::{Command, Outcome, types::{RemoteAction, RemoteCommand, RemoteInput, uuid_v4}};
use rune::time::Instant;
use serde_json::{Value, json};

use super::super::session::SessionAttachment;
use super::input::{self, InputState, InputStep};
use super::{ExecPhase, StepOutcome, cdp_err_msg, cmd_tab_id, op_fail, resolve_tab_and_guard, send_rpc_cdp};
use super::super::super::host::BrowserRpcHost;

const LEASE: Duration = Duration::from_secs(20);

#[derive(Default)]
pub(in super::super) enum Lease {
    #[default]
    Idle,
    Active { tab: u64, token: Box<str>, expires: Instant, frame: Option<Box<Frame>> },
}

pub(in super::super) struct Frame {
    id: String,
    generation: u64,
    size: (f64, f64),
}

impl Lease {
    pub(super) fn held(&self, now: Instant) -> bool {
        matches!(self, Self::Active { expires, .. } if now < *expires)
    }

    fn matches(&self, tab_id: u64, key: &str, now: Instant) -> bool {
        matches!(self, Self::Active { tab, token, expires, .. } if *tab == tab_id && token.as_ref() == key && now < *expires)
    }
}

enum Stage {
    Viewport { request: u64, input: Option<(Box<Frame>, RemoteInput)> },
    Capture { request: u64, size: (f64, f64) },
    Input(Box<InputState>),
}

pub(super) struct Pending {
    pub host_id: u64,
    generation: u64,
    token: Box<str>,
    stage: Stage,
}

pub(super) fn start(
    att: &mut SessionAttachment, app: &mut dyn BrowserRpcHost, cmd: &Command, remote: &RemoteCommand, now: Instant,
) -> Result<StepOutcome, Outcome> {
    let id = resolve_tab_and_guard(att, app, cmd_tab_id(cmd)?, "screenshot")?;
    let generation = att.generation_of(id);
    if matches!(remote.action, RemoteAction::Start) {
        if att.remote.held(now) || !att.active_commands.is_empty() {
            return Err(op_fail("Browser is busy. Retry when the current action finishes."));
        }
        att.remote = Lease::Active { tab: id, token: remote.token.as_str().into(), expires: now + LEASE, frame: None };
        return Ok(StepOutcome::Done(Outcome::ok(json!({"remote": true}), vec![])));
    }
    if !att.remote.matches(id, &remote.token, now) {
        return Err(op_fail("Remote control expired."));
    }
    let Lease::Active { expires, frame, .. } = &mut att.remote else { return Err(op_fail("Not connected.")) };
    *expires = now + LEASE;
    let input = match &remote.action {
        RemoteAction::Stop => {
            att.remote = Lease::Idle;
            return Ok(StepOutcome::Done(Outcome::ok(json!({}), vec![])));
        }
        RemoteAction::Frame => None,
        RemoteAction::Input { frame: wanted, input } => {
            let current = frame.take().filter(|f| f.id == *wanted && f.generation == generation)
                .ok_or_else(|| op_fail("Page changed. Refresh the browser image."))?;
            Some((current, input.clone()))
        }
        RemoteAction::Start => unreachable!(),
    };
    let request = send_rpc_cdp(app, id, "Page.getLayoutMetrics", json!({}), None).map_err(op_fail)?;
    Ok(StepOutcome::Pending(ExecPhase::Remote(Box::new(Pending {
        host_id: id, generation, token: remote.token.as_str().into(), stage: Stage::Viewport { request, input },
    }))))
}

impl Pending {
    pub(super) fn next_wake(&self) -> Option<Instant> {
        match &self.stage {
            Stage::Input(state) => state.next_wake(),
            _ => None,
        }
    }

    pub(super) fn cancel(&mut self, app: &mut dyn BrowserRpcHost) {
        match &mut self.stage {
            Stage::Viewport { request, .. } | Stage::Capture { request, .. } => app.browser_mut().host.cancel_cdp(*request),
            Stage::Input(state) => state.cancel_cleanup(app),
        }
    }

    pub(super) fn poll(&mut self, att: &mut SessionAttachment, app: &mut dyn BrowserRpcHost, now: Instant) -> Option<Outcome> {
        let id = self.host_id;
        if !att.remote.matches(id, &self.token, now) || att.generation_of(id) != self.generation {
            self.cancel(app);
            return Some(op_fail("Remote control expired or the page changed."));
        }
        let request = match &mut self.stage {
            Stage::Input(state) => return input::step_input(att, app, state, now),
            Stage::Viewport { request, .. } | Stage::Capture { request, .. } => *request,
        };
        let response = match app.browser_mut().host.take_cdp_response(request)? {
            Ok(value) => value,
            Err(error) => return Some(op_fail(cdp_err_msg(&error))),
        };
        match &mut self.stage {
            Stage::Viewport { input, .. } => {
                let viewport = &response["cssVisualViewport"];
                let (Some(w), Some(h)) = (viewport["clientWidth"].as_f64(), viewport["clientHeight"].as_f64()) else {
                    return Some(op_fail("Missing viewport."));
                };
                if w <= 0.0 || h <= 0.0 {
                    return Some(op_fail("Empty viewport."));
                }
                if let Some((frame, action)) = input.take() {
                    if frame.size != (w, h) {
                        return Some(op_fail("Viewport changed. Refresh the browser image."));
                    }
                    let scale = app.browser().host.tab(id).map_or(1.0, |tab| tab.emulation_info().0);
                    let steps = match input_steps(action, w * scale, h * scale, now) {
                        Ok(steps) => steps,
                        Err(error) => return Some(error),
                    };
                    match input::launch_steps(att, app, id, steps) {
                        StepOutcome::Done(outcome) => return Some(outcome),
                        StepOutcome::Pending(ExecPhase::Input(state)) => self.stage = Stage::Input(Box::new(state)),
                        _ => unreachable!(),
                    }
                } else {
                    let params = json!({"format": "jpeg", "quality": 65, "captureBeyondViewport": false});
                    match send_rpc_cdp(app, id, "Page.captureScreenshot", params, None) {
                        Ok(request) => self.stage = Stage::Capture { request, size: (w, h) },
                        Err(error) => return Some(op_fail(error)),
                    }
                }
                None
            }
            Stage::Capture { size, .. } => {
                let Some(image) = response["data"].as_str().filter(|s| !s.is_empty() && s.len() <= 6_900_000) else {
                    return Some(op_fail("Invalid or oversized browser screenshot."));
                };
                let Some(tab) = att.wire_tab(app, id) else { return Some(op_fail("Tab unavailable.")) };
                let Lease::Active { frame, .. } = &mut att.remote else { return Some(op_fail("Remote control expired.")) };
                let key = uuid_v4();
                let value = json!({"frame": key, "width": size.0, "height": size.1, "image": image, "url": tab.url});
                *frame = Some(Box::new(Frame { id: key, generation: self.generation, size: *size }));
                Some(Outcome::ok(value, vec![]))
            }
            Stage::Input(_) => unreachable!(),
        }
    }
}

fn input_steps(action: RemoteInput, w: f64, h: f64, now: Instant) -> Result<VecDeque<InputStep>, Outcome> {
    let mut steps = VecDeque::new();
    let mouse = |params: Value| InputStep::SendInput { method: "Input.dispatchMouseEvent", params };
    let button = |x: f64, y: f64, down: bool| mouse(json!({
        "type": if down { "mousePressed" } else { "mouseReleased" },
        "x": x*w, "y": y*h, "button": "left", "buttons": u8::from(down), "clickCount": 1,
    }));
    match action {
        RemoteInput::Text { text } => steps.push_back(InputStep::InsertText(text)),
        RemoteInput::Key { key } => steps.push_back(InputStep::DispatchKey(parse_key_chord(&key).map_err(op_fail)?)),
        RemoteInput::Tap { x, y } => {
            steps.push_back(button(x, y, true));
            steps.push_back(button(x, y, false));
        }
        RemoteInput::Scroll { x, y, delta_y } => steps.push_back(mouse(json!({
            "type": "mouseWheel", "x": x*w, "y": y*h, "deltaX": 0, "deltaY": delta_y,
        }))),
        RemoteInput::Drag { points } => {
            let [first, .., last] = points.as_slice() else { return Err(op_fail("Missing drag endpoints.")) };
            steps.push_back(button(first.x, first.y, true));
            for pair in points.windows(2) {
                let p = &pair[1];
                if p.elapsed < pair[0].elapsed || !(0.0..=5000.0).contains(&(p.elapsed - first.elapsed)) {
                    return Err(op_fail("Invalid drag timing."));
                }
                steps.push_back(InputStep::WaitUntil(now + Duration::from_secs_f64((p.elapsed - first.elapsed) / 1000.0)));
                steps.push_back(mouse(json!({"type": "mouseMoved", "x": p.x*w, "y": p.y*h, "button": "left", "buttons": 1})));
            }
            steps.push_back(button(last.x, last.y, false));
        }
    }
    Ok(steps)
}
