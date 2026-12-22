//! The server ranks root sessions. Keep the matching message's own session for
//! navigation: a subagent's message isn't in the root timeline.
use std::sync::Arc;

use opencode_search::fulltext::{self, Kind, Snippet};
use serde::Deserialize;
use serde_json::value::RawValue;

use crate::client::{Server, encode_component};
use crate::model::SessionInfo;
use crate::wire_error::WireError;

pub struct ResultRow {
    pub session: SessionInfo,
    pub context: Option<Arc<Context>>,
}

impl From<SessionInfo> for ResultRow {
    fn from(session: SessionInfo) -> Self {
        Self { session, context: None }
    }
}

#[derive(Debug, Hash)]
pub struct Context {
    pub session: Box<str>,
    pub message: Option<Box<str>>,
    pub kind: Kind,
    pub snippet: Snippet,
    pub more: usize,
}

impl Context {
    pub fn estimated_bytes(&self) -> usize {
        size_of::<Self>()
            + self.session.len()
            + self.message.as_deref().map_or(0, str::len)
            + self.snippet.text.capacity()
            + self.snippet.marks.capacity() * size_of::<std::ops::Range<usize>>()
    }

    /// Timeline Find takes a literal string. For disjoint FTS terms, jump to
    /// one that actually occurs in the selected message.
    pub fn find_text<'a>(&'a self, query: &'a str) -> &'a str {
        let text = &self.snippet.text;
        if text.to_lowercase().contains(&query.to_lowercase()) {
            return query;
        }
        self.snippet.marks.iter().max_by_key(|r| r.len()).map_or(query, |r| &text[r.clone()])
    }
}

#[derive(Deserialize)]
struct Page<'a> {
    #[serde(borrow)]
    data: Vec<Item<'a>>,
}

#[derive(Deserialize)]
struct Item<'a> {
    #[serde(borrow)]
    session: &'a RawValue,
    matches: Vec<Hit>,
}

#[derive(Deserialize)]
struct Hit {
    #[serde(rename = "sessionID")]
    session: Box<str>,
    #[serde(rename = "messageID")]
    message: Option<Box<str>>,
    #[serde(rename = "type")]
    kind: Box<str>,
    snippet: String,
}

fn decode(bytes: &[u8], query: &str) -> Result<Vec<ResultRow>, String> {
    let page: Page<'_> = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let words = query.split(|c: char| !c.is_alphanumeric()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
    let mut rows = Vec::with_capacity(page.data.len());
    for item in page.data {
        let Some(session) = SessionInfo::parse_session_bytes(item.session.get().as_bytes())? else { continue };
        let mut hits = item.matches;
        hits.retain(|h| &*h.kind != "title" || &*h.session != session.id.as_str());
        let best = hits.iter().position(|h| h.message.is_some()).or_else(|| (!hits.is_empty()).then_some(0));
        let context = best.map(|i| {
            let hit = hits.swap_remove(i);
            let kind = match &*hit.kind {
                _ if &*hit.session != session.id.as_str() => Kind::Subagent,
                "user" => Kind::UserPrompt,
                "compaction" => Kind::Summary,
                _ => Kind::AssistantReply,
            };
            // Stemming can match a word with no literal substring. Keep that
            // excerpt even when the local highlighter cannot mark it.
            let snippet = fulltext::snippet(&hit.snippet, &words, 96).unwrap_or(Snippet {
                text: hit.snippet,
                marks: Vec::new(),
                cut_before: false,
                cut_after: false,
            });
            Arc::new(Context { session: hit.session, message: hit.message, kind, snippet, more: hits.len() })
        });
        rows.push(ResultRow { session, context });
    }
    Ok(rows)
}

impl Server {
    /// Empty queries list recent sessions. Older servers only expose the title filter.
    pub async fn search_sessions(
        &self,
        query: &str,
        directory: Option<&str>,
        project: Option<&str>,
        archived: bool,
    ) -> Result<Vec<ResultRow>, WireError> {
        let mut scope = format!("archived={archived}&limit=50");
        if let Some(id) = project {
            scope.push_str("&project=");
            scope.push_str(&encode_component(id));
        }
        if let Some(dir) = directory {
            scope.push_str("&directory=");
            scope.push_str(&encode_component(dir));
        }
        let encoded = encode_component(query);
        if !query.is_empty()
            && let Ok(rows) = self
                .get_json_with(&format!("/api/experimental/session/search?{scope}&query={encoded}"), |bytes| {
                    decode(bytes, query)
                }).await
        {
            return Ok(rows);
        }
        self.fetch_sessions(&format!("/api/session?parentID=null&{scope}&search={encoded}")).await
            .map(|sessions| sessions.into_iter().filter(|s| s.parent.is_none()).map(ResultRow::from).collect())
    }
}
