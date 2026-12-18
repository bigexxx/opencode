//! Short action labels and targets for the transcript. Only show named fields
//! here: arbitrary input belongs in the technical details disclosure.
use std::borrow::Cow;

use opencode_i18n::t;
use rune::{El, row, text};

use super::{Call, Phase};
use crate::palette::Pal;
use crate::style::UI;

pub(crate) fn action(name: &str) -> Cow<'static, str> {
    let known = match name {
        "browser.tabs.list" => t!("ui.tool.activity.listTabs"),
        "browser.find" => t!("ui.tool.activity.findOnPage"),
        "browser.click" => t!("ui.tool.activity.clickOnPage"),
        "browser.snapshot" => t!("ui.tool.activity.readPage"),
        "browser.screenshot" => t!("ui.tool.activity.screenshot"),
        _ => crate::turns::tool_title(name),
    };
    if known != name {
        return Cow::Owned(known.to_owned());
    }
    let (source, operation) = name.rsplit_once('.').unwrap_or(("", name));
    let mut label = String::new();
    let mut lower = false;
    for ch in operation.chars() {
        if matches!(ch, '-' | '_') {
            label.push(' ');
        } else if label.is_empty() {
            label.extend(ch.to_uppercase());
        } else if lower && ch.is_uppercase() {
            label.push(' ');
            label.extend(ch.to_lowercase());
        } else {
            label.push(ch);
        }
        lower = ch.is_lowercase() || ch.is_ascii_digit();
    }
    if operation == "exec" {
        label = t!("ui.tool.activity.runCommand").to_owned();
    }
    if !source.is_empty() {
        label.push_str(" · ");
        label.push_str(source.split('.').next().unwrap_or(source));
    }
    Cow::Owned(label)
}

pub(super) fn target(c: &Call) -> Option<String> {
    let sum = c.summary();
    let value = match c.name {
        "shell" | "bash" => sum.command(),
        "grep" | "glob" => sum.input.pattern().or_else(|| sum.input.path()),
        "subagent" | "task" => sum.input.description().or_else(|| sum.agent_non_empty()),
        _ => sum.generic_subtitle().or_else(|| sum.input.path()),
    }?;
    let (line, _) = super::plain::one_line_prefix(value, 240);
    (!line.is_empty()).then_some(line)
}

pub(super) fn status(phase: Phase) -> &'static str {
    match phase {
        Phase::Pending => t!("ui.tool.activity.preparing"),
        Phase::Running => t!("ui.tool.execute.running"),
        Phase::Stopped => t!("ui.timeline.shell.stopped"),
        Phase::Completed => t!("ui.tool.execute.completed"),
        Phase::Errored => t!("ui.toolErrorCard.failed"),
    }
}

pub(super) fn badge(p: &Pal, phase: Phase) -> El {
    crate::activity::tag(p, status(phase), phase == Phase::Errored)
}

pub(crate) fn preview(p: &Pal, call: &Call, live: bool) -> El {
    let (label, subject, phase) = if call.name == "execute"
        && let Some(nested) = super::execute::preview(call, live)
    {
        nested
    } else {
        (action(call.name).into_owned(), target(call), super::chrome::phase(call, live))
    };
    let target = subject.map(|name| {
        text(name).font(UI).color(p.text).dir(rune::Direction::Auto).truncate_fade().shrink().min_w(0.0)
    });
    row().key("activity-preview").w_full().h(24.0).gap(6.0).center_y()
        .child(text(label).font(UI).color(p.muted).truncate().shrink())
        .children(target)
        .child(badge(p, phase))
}
