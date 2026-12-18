//! Build and cache the visible call rows from execute metadata.

use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::fmt;
use std::rc::Rc;

use opencode_kit::json::lenient::{
    KeyStr, StrictIgnored, StrictLenientStr, lenient_arms, strict_drain_seq,
};
use opencode_kit::model::ToolPayload;
use serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{Value, value::RawValue};

use super::{FlatCall, FlatCallsPlan};
use crate::tools::plain::one_line_prefix;
use crate::tools::{byte_lru_cache, byte_lru_cache_bytes, byte_lru_rest_trim};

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

impl<'de> Deserialize<'de> for RawCall<'de> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = RawCall<'de>;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("tool call object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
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
            }
        }
        d.deserialize_map(V)
    }
}

fn build_flat_calls_plan(raw_meta: &str, limit: usize) -> FlatCallsPlan {
    #[derive(serde::Deserialize)]
    struct Meta<'a> {
        #[serde(borrow, default, rename = "toolCalls")]
        tool_calls: Vec<&'a RawValue>,
    }
    let Ok(meta) = serde_json::from_str::<Meta<'_>>(raw_meta) else {
        return FlatCallsPlan::default();
    };
    let valid: Vec<_> = meta
        .tool_calls
        .into_iter()
        .filter_map(|rv| {
            let c = serde_json::from_str::<RawCall<'_>>(rv.get()).ok()?;
            let tool = c.tool?;
            Some((tool, c.status, c.input))
        })
        .collect();
    let total = valid.len();
    let hidden = total.saturating_sub(limit);
    let visible = valid
        .into_iter()
        .skip(hidden)
        .map(|(tool, status, raw_in)| {
            let input = raw_in
                .and_then(|rv| serde_json::from_str::<InputSummary>(rv.get()).ok())
                .unwrap_or_default();
            FlatCall {
                tool: tool.into_owned().into_boxed_str(),
                args_summary: input.summary.map(String::into_boxed_str),
                raw_input_range: input
                    .has_entries
                    .then(|| raw_in.and_then(|rv| subslice_range(raw_meta, rv.get())))
                    .flatten(),
                running: status == CallStatus::Running,
                failed: status == CallStatus::Error,
                interrupted: status == CallStatus::Interrupted,
            }
        })
        .collect::<Vec<_>>()
        .into_boxed_slice();
    FlatCallsPlan { hidden, visible }
}

const FLAT_CALLS_CAP: usize = 8;
const FLAT_CALLS_MAX_BYTES: usize = 2 << 20;
type PlanKey = (Box<str>, u64, usize);

thread_local! {
    static FLAT_CALLS_CACHE: RefCell<VecDeque<(PlanKey, usize, Rc<FlatCallsPlan>)>> = const { RefCell::new(VecDeque::new()) };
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
    InputSummary::deserialize(input).ok()?.summary
}
