//! Home searches the selected project's directories, or the whole server.
//! Only the current request can supply excerpts or navigation targets.
use std::collections::HashSet;
use std::sync::Arc;

use opencode_kit::client::Server;
use opencode_kit::model::SessionInfo;
use opencode_kit::servers::ServerKey;
use opencode_kit::session_search::{Context, ResultRow};
use rune::machine::{Attempt, Seq};
use rune::{Latest, Waker};

use crate::home_search::looks_like_session_id;

const DEBOUNCE: f64 = 0.150;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteTarget {
    pub server: ServerKey,
    pub scope: String,
    pub directories: Option<Vec<String>>,
    pub archived: bool,
}

struct Request {
    target: RemoteTarget,
    query: String,
}

#[derive(Default)]
enum State {
    #[default]
    Idle,
    Waiting(Request, f64),
    Loading(Request, Attempt),
    Ready(Request, Vec<ResultRow>),
    Failed(Request),
}

enum Event {
    Start(Request, f64),
    Dispatch(Attempt),
    Answer(Attempt, Option<Vec<ResultRow>>),
    Clear,
}

enum Effect {
    Cancel,
    Fetch,
}

impl State {
    fn request(&self) -> Option<&Request> {
        match self {
            Self::Idle => None,
            Self::Waiting(r, _) | Self::Loading(r, _) | Self::Ready(r, _) | Self::Failed(r) => Some(r),
        }
    }

    fn step(&mut self, event: Event) -> Option<Effect> {
        let previous = std::mem::take(self);
        match (previous, event) {
            (old, Event::Start(request, now)) => {
                *self = Self::Waiting(request, now + DEBOUNCE);
                return matches!(old, Self::Loading(..)).then_some(Effect::Cancel);
            }
            (Self::Waiting(request, _), Event::Dispatch(attempt)) => {
                *self = Self::Loading(request, attempt);
                return Some(Effect::Fetch);
            }
            (Self::Loading(request, expected), Event::Answer(attempt, rows)) if expected == attempt => {
                *self = match rows {
                    Some(rows) => Self::Ready(request, rows),
                    None => Self::Failed(request),
                };
            }
            (old, Event::Clear) => return matches!(old, Self::Loading(..)).then_some(Effect::Cancel),
            (old, _) => *self = old,
        }
        None
    }
}

#[derive(Default)]
pub struct RemoteSearch {
    state: State,
    seq: Seq,
    worker: Latest<(Attempt, Option<Vec<ResultRow>>)>,
}

impl RemoteSearch {
    pub fn set_waker(&mut self, waker: Waker) {
        self.worker = Latest::new(waker);
    }

    pub fn due(&self) -> Option<f64> {
        match self.state {
            State::Waiting(_, due) => Some(due),
            _ => None,
        }
    }

    pub fn pending(&self, query: &str) -> bool {
        matches!(&self.state, State::Waiting(r, _) | State::Loading(r, _) if r.query == query)
    }

    pub fn estimated_bytes(
        &self,
        seen: &mut HashSet<usize>,
        session_bytes: fn(&SessionInfo, &mut HashSet<usize>) -> usize,
    ) -> usize {
        let Some(r) = self.state.request() else { return 0 };
        let mut total = r.query.capacity() + r.target.scope.capacity();
        if let Some(dirs) = &r.target.directories {
            total += dirs.capacity() * size_of::<String>() + dirs.iter().map(String::capacity).sum::<usize>();
        }
        if let State::Ready(_, rows) = &self.state {
            total += rows.capacity() * size_of::<ResultRow>();
            for row in rows {
                total += session_bytes(&row.session, seen) + row.context.as_ref().map_or(0, |c| c.estimated_bytes());
            }
        }
        total
    }

    pub fn results_for(&self, scope: &str, archived: bool, query: &str) -> &[ResultRow] {
        match &self.state {
            State::Ready(r, rows) if r.target.scope == scope && r.target.archived == archived && r.query == query => rows,
            _ => &[],
        }
    }

    pub fn session(&self, id: &str) -> Option<&SessionInfo> {
        let State::Ready(_, rows) = &self.state else { return None };
        rows.iter().find(|r| r.session.id == id).map(|r| &r.session)
    }

    pub fn context(&self, id: &str, query: &str) -> Option<&Arc<Context>> {
        let State::Ready(r, rows) = &self.state else { return None };
        if r.query != query {
            return None;
        }
        rows.iter().find(|r| r.session.id == id)?.context.as_ref()
    }

    pub fn affects(&self, server: &ServerKey) -> bool {
        self.state.request().is_some_and(|r| r.target.server == *server)
    }

    pub fn remove(&mut self, server: &ServerKey, ids: &[String]) -> bool {
        let State::Ready(r, rows) = &mut self.state else { return false };
        if r.target.server != *server {
            return false;
        }
        let before = rows.len();
        rows.retain(|row| !ids.iter().any(|id| row.session.id == *id));
        before != rows.len()
    }

    pub fn rename(&mut self, server: &ServerKey, id: &str, title: &str) -> bool {
        if let State::Ready(r, rows) = &mut self.state
            && r.target.server == *server
            && let Some(row) = rows.iter_mut().find(|row| row.session.id == id)
            && &*row.session.title != title
        {
            row.session.title = title.into();
            return true;
        }
        false
    }

    pub fn needs_clear(&self) -> bool {
        !matches!(self.state, State::Idle)
    }

    pub fn clear(&mut self) {
        if let Some(Effect::Cancel) = self.state.step(Event::Clear) {
            self.worker.cancel();
        }
    }

    pub fn take_ready(&self) -> Option<(Attempt, Option<Vec<ResultRow>>)> {
        self.worker.take()
    }

    pub fn needs_sync(&self, query: &str, target: &RemoteTarget, connected: bool, now: f64) -> bool {
        if !connected || query.is_empty() || looks_like_session_id(query) {
            return self.needs_clear();
        }
        self.state.request().is_none_or(|r| r.query != query || r.target != *target)
            || self.due().is_some_and(|due| now + 1e-9 >= due)
    }

    pub fn poll_with(
        &mut self,
        fetched: Option<(Attempt, Option<Vec<ResultRow>>)>,
        query: &str,
        target: RemoteTarget,
        connected: bool,
        server: Option<Server>,
        now: f64,
    ) -> bool {
        let Some(server) = server.filter(|_| connected && !query.is_empty() && !looks_like_session_id(query)) else {
            self.clear();
            return true;
        };
        if self.state.request().is_none_or(|r| r.query != query || r.target != target) {
            let request = Request { query: query.to_owned(), target };
            if let Some(Effect::Cancel) = self.state.step(Event::Start(request, now)) {
                self.worker.cancel();
            }
            return true;
        }
        if let Some((attempt, rows)) = fetched {
            self.state.step(Event::Answer(attempt, rows));
        }
        if self.due().is_some_and(|due| now + 1e-9 >= due) {
            let attempt = self.seq.next();
            if let Some(Effect::Fetch) = self.state.step(Event::Dispatch(attempt)) {
                self.worker.request(query.to_owned(), move |q| (attempt, fetch(&server, &q, target)));
            }
        }
        true
    }
}

fn fetch(server: &Server, query: &str, target: RemoteTarget) -> Option<Vec<ResultRow>> {
    let dirs = target.directories.as_deref().unwrap_or_default();
    if !target.archived && dirs.len() <= 1 {
        return server.search_sessions(query, dirs.first().map(String::as_str), false).ok();
    }
    let scopes: Vec<_> = if dirs.is_empty() { vec![None] } else { dirs.iter().map(|d| Some(d.as_str())).collect() };
    let pages: &[bool] = if target.archived { &[false, true] } else { &[false] };
    let requests = pages.iter().flat_map(|&archived| scopes.iter().map(move |&dir| (dir, archived)));
    let page = |(dir, archived)| server.search_sessions(query, dir, archived).ok();
    #[cfg(not(target_arch = "wasm32"))]
    let answers = std::thread::scope(|scope| {
        let jobs: Vec<_> = requests.map(|request| scope.spawn(move || page(request))).collect();
        jobs.into_iter().filter_map(|j| j.join().ok().flatten()).collect::<Vec<_>>()
    });
    #[cfg(target_arch = "wasm32")]
    let answers: Vec<_> = requests.filter_map(page).collect();
    if answers.is_empty() {
        return None;
    }
    let mut seen = HashSet::new();
    Some(
        answers
            .into_iter()
            .flatten()
            .filter(|r| r.session.parent.is_none() && seen.insert(r.session.id.clone()))
            .take(50)
            .collect(),
    )
}
