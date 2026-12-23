//! Build and cache the visible call rows from execute metadata.

use std::borrow::Cow;
use std::cell::RefCell;
use std::fmt;
use std::rc::Rc;

use opencode_kit::json::lenient::{
    KeyStr, StrictIgnored, StrictLenientStr, lenient_arms, map_visitor,
    strict_drain_seq,
};
use opencode_kit::model::ToolPayload;
use serde::de::{self, Deserialize, DeserializeSeed, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{Value, value::RawValue};

use super::{FlatCall, FlatCallsPlan};
use crate::tools::{Call, Phase, description};
use crate::tools::plain::one_line_prefix;
use crate::tools::{byte_lru_cache, byte_lru_cache_bytes, byte_lru_rest_trim};

impl FlatCall {
    pub(super) fn phase(&self, live: bool) -> Phase {
        if self.interrupted || (self.running && !live) { return Phase::Stopped }
        if self.failed { return Phase::Errored }
        if self.running { return Phase::Running }
        Phase::Completed
    }
}

pub(in crate::tools) fn preview(c: &Call, live: bool) -> Option<(String, Option<String>, Phase)> {
    let plan = flat_calls_plan(c.id, c.payload, super::CALLS_SHOWN);
    let calls = &plan.visible;
    let active = calls.iter().rfind(|fc| fc.running && live)
        .or_else(|| calls.iter().rfind(|fc| fc.failed))
        .or_else(|| calls.last())?;
    Some((description::action(&active.tool).into_owned(), active.args_summary.as_deref().map(str::to_owned), active.phase(live)))
}

impl FlatCallsPlan {
    fn retained_bytes(&self) -> usize {
        self.visible.iter().fold(std::mem::size_of::<Self>(), |acc, fc| {
            acc.saturating_add(std::mem::size_of::<FlatCall>())
                .saturating_add(fc.tool.len())
                .saturating_add(fc.args_summary.as_deref().map_or(0, str::len))
        })
    }
}

/// Returns `(start, end)` byte offsets of borrowed subslice `sub` inside `base`, verified safely
/// without `unsafe` via pointer distance and UTF-8 boundary slicing.
fn subslice_range(base: &str, sub: &str) -> Option<(u32, u32)> {
    let start = (sub.as_ptr() as usize).checked_sub(base.as_ptr() as usize)?;
    let end = start.checked_add(sub.len())?;
    let slice = base.get(start..end)?;
    if !std::ptr::eq(slice.as_ptr(), sub.as_ptr()) {
        return None;
    }
    Some((u32::try_from(start).ok()?, u32::try_from(end).ok()?))
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum CallStatus {
    #[default]
    Other,
    Running,
    Error,
    Interrupted,
}

#[derive(Default)]
struct RawCall<'a> {
    tool: Option<Cow<'a, str>>,
    status: CallStatus,
    input: Option<&'a RawValue>,
}

// Decode each `toolCalls` element directly on the shared stream (no intermediate `Vec<&RawValue>`):
// non-object elements yield `tool: None` (arrays drain via `IgnoredAny`), while malformed syntax or
// `serde_json`-rejected tokens (`1e999`, lone surrogates, or recursion-limit overflow) abort the
// enclosing decode, matching `details::calls`.
map_visitor!('de, RawCall<'de>, RawCall::default(), |map| {
    let mut out = RawCall::default();
    while let Some(KeyStr(key)) = map.next_key::<KeyStr<'de>>()? {
        match &*key {
            "tool" => out.tool = map.next_value::<StrictLenientStr<'de>>()?.0,
            "status" => {
                out.status = match map.next_value::<StrictLenientStr<'de>>()?.0.as_deref() {
                    Some("running") => CallStatus::Running,
                    Some("error") => CallStatus::Error,
                    Some("interrupted") => CallStatus::Interrupted,
                    _ => CallStatus::Other,
                };
            }
            "input" => out.input = map.next_value::<Option<&'de RawValue>>()?,
            _ => {
                map.next_value::<de::IgnoredAny>()?;
            }
        }
    }
    Ok(out)
});

/// Caps upfront ring capacity so an arbitrarily large `limit` cannot over-allocate before reading.
const INITIAL_RING_CAP: usize = 64;

#[derive(Default)]
struct CallRing<'a> {
    hidden: usize,
    visible: Vec<RawCall<'a>>,
}

struct ToolCallsSeed(usize);

impl<'de> DeserializeSeed<'de> for ToolCallsSeed {
    type Value = CallRing<'de>;

    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Self::Value, D::Error> {
        d.deserialize_seq(self)
    }
}

impl<'de> Visitor<'de> for ToolCallsSeed {
    type Value = CallRing<'de>;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a toolCalls array")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
        let limit = self.0;
        let mut visible = Vec::with_capacity(limit.min(INITIAL_RING_CAP));
        let mut head = 0usize;
        let mut hidden = 0usize;
        while let Some(call) = seq.next_element::<RawCall<'de>>()? {
            if call.tool.is_none() {
                continue;
            }
            if limit == 0 {
                hidden += 1;
                continue;
            }
            if visible.len() == limit {
                visible[head] = call;
                head += 1;
                if head == limit {
                    head = 0;
                }
                hidden += 1;
            } else {
                visible.push(call);
            }
        }
        if head > 0 {
            visible.rotate_left(head);
        }
        Ok(CallRing { hidden, visible })
    }
}

struct MetaSeed(usize);

impl<'de> DeserializeSeed<'de> for MetaSeed {
    type Value = CallRing<'de>;

    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Self::Value, D::Error> {
        d.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for MetaSeed {
    type Value = CallRing<'de>;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("execute metadata object")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
        let mut calls: Option<CallRing<'de>> = None;
        while let Some(KeyStr(key)) = map.next_key::<KeyStr<'de>>()? {
            if &*key == "toolCalls" {
                if calls.is_some() {
                    return Err(de::Error::duplicate_field("toolCalls"));
                }
                calls = Some(map.next_value_seed(ToolCallsSeed(self.0))?);
            } else {
                // Match `serde_derive` / `details::calls::MetaCalls` (`ignore_value`) so unknown
                // sibling fields (such as large escaped `output`) skip without copying into
                // `serde_json`'s scratch buffer and match prior `1e999` / lone-surrogate handling.
                map.next_value::<de::IgnoredAny>()?;
            }
        }
        Ok(calls.unwrap_or_default())
    }
}

fn build_flat_calls_plan(raw_meta: &str, limit: usize) -> FlatCallsPlan {
    let mut de = serde_json::Deserializer::from_str(raw_meta);
    let Ok(parsed) = MetaSeed(limit).deserialize(&mut de) else {
        return FlatCallsPlan::default();
    };
    if de.end().is_err() {
        return FlatCallsPlan::default();
    }
    let mut visible = Vec::with_capacity(parsed.visible.len());
    for c in parsed.visible {
        let Some(tool) = c.tool else { continue };
        let input = c
            .input
            .and_then(|raw| serde_json::from_str::<InputSummary>(raw.get()).ok())
            .unwrap_or_default();
        visible.push(FlatCall {
            tool: tool.into_owned().into_boxed_str(),
            args_summary: input.summary.map(String::into_boxed_str),
            raw_input_range: input
                .has_entries
                .then(|| c.input.and_then(|raw| subslice_range(raw_meta, raw.get())))
                .flatten(),
            running: c.status == CallStatus::Running,
            failed: c.status == CallStatus::Error,
            interrupted: c.status == CallStatus::Interrupted,
        });
    }
    FlatCallsPlan { hidden: parsed.hidden, visible: visible.into_boxed_slice() }
}

const FLAT_CALLS_CAP: usize = 8;
const FLAT_CALLS_MAX_BYTES: usize = 2 << 20;
type PlanKey = (Box<str>, u64, usize);

thread_local! {
    static FLAT_CALLS_CACHE: RefCell<Vec<(PlanKey, usize, Rc<FlatCallsPlan>)>> = const { RefCell::new(Vec::new()) };
    static FLAT_CALLS_REST: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

const FLAT_CALLS_MAINT_CAP: usize = 2;
const FLAT_CALLS_MAINT_BYTES: usize = 256 << 10;

fn rest_flat_calls_cache() {
    rest_trim(true);
}

pub(in crate::tools) fn rest_trim(full_rest: bool) {
    byte_lru_rest_trim(&FLAT_CALLS_CACHE, full_rest, FLAT_CALLS_MAINT_CAP, FLAT_CALLS_MAINT_BYTES);
}

pub(in crate::tools) fn flat_calls_cache_bytes() -> usize {
    byte_lru_cache_bytes(&FLAT_CALLS_CACHE)
}

pub(super) fn flat_calls_plan(id: &str, payload: &ToolPayload, limit: usize) -> Rc<FlatCallsPlan> {
    let hash = payload.summary().metadata_hash;
    byte_lru_cache(
        &FLAT_CALLS_CACHE,
        &FLAT_CALLS_REST,
        rest_flat_calls_cache,
        FLAT_CALLS_CAP,
        FLAT_CALLS_MAX_BYTES,
        |(cid, h, lim)| *h == hash && *lim == limit && cid.as_ref() == id,
        || {
            let raw_meta = payload.raw_metadata();
            let plan = build_flat_calls_plan(&raw_meta, limit);
            let bytes = id.len().saturating_add(plan.retained_bytes());
            ((id.into(), hash, limit), bytes, Rc::new(plan))
        },
    )
}

/// Show one target regardless of JSON key order. Never materialize unrelated
/// fields (e.g. a file's contents) just to render a collapsed call.
const TARGETS: &[&str] = &[
    "command", "description", "query", "pattern", "path", "filePath", "file_path", "url", "target", "name", "agent",
];

#[derive(Default)]
struct InputSummary {
    has_entries: bool,
    summary: Option<String>,
}

impl<'de> Deserialize<'de> for InputSummary {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            lenient_arms!(InputSummary, InputSummary::default());

            fn visit_seq<A: SeqAccess<'de>>(self, seq: A) -> Result<Self::Value, A::Error> {
                strict_drain_seq(seq)?;
                Ok(InputSummary::default())
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut has_entries = false;
                let mut priority = TARGETS.len();
                let mut summary = None;
                while let Some(KeyStr(key)) = map.next_key::<KeyStr<'de>>()? {
                    has_entries = true;
                    let Some(index) = TARGETS[..priority].iter().position(|field| *field == key) else {
                        map.next_value::<StrictIgnored>()?;
                        continue;
                    };
                    if let Some(value) = map.next_value::<StrictLenientStr<'de>>()?.0.filter(|v| !v.trim().is_empty()) {
                        summary = Some(one_line_prefix(&value, 240).0);
                        priority = index;
                    }
                }
                Ok(InputSummary { has_entries, summary })
            }
        }
        d.deserialize_any(V)
    }
}

/// The same compact target for an input already parsed as a [`Value`].
pub(in crate::tools) fn call_args_summary(input: &Value) -> Option<String> {
    TARGETS.iter().find_map(|key| input.get(*key)?.as_str().filter(|s| !s.trim().is_empty()))
        .map(|s| one_line_prefix(s, 240).0)
}
