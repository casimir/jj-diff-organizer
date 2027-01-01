use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use jjdo_core::jj::{Jj, now_ms};
use jjdo_core::pty::Pty;
use jjdo_core::repo::Repo;
use jjdo_core::review::Store;
use jjdo_core::watch::{OpWatch, ReviewWatch, WorkspaceWatch};
use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget, Manager};

pub struct Session {
    pub(crate) jj: Jj,
    pub(crate) pty: Mutex<Option<Pty>>,
    pub(crate) review: Mutex<Store>,
    pub(crate) watch_failure: Mutex<Option<WatchFailure>>,

    focused: Arc<AtomicBool>,
    _review_watch: ReviewWatch,
    op_watch: OpWatch,
    workspace_watch: Mutex<Option<WorkspaceWatch>>,
}

/// The last failed start of the working copy watcher.
#[derive(Clone, Serialize)]
pub struct WatchFailure {
    time: u64,
    message: String,
}

pub enum Insert {
    Inserted,
    ShownElsewhere { by: String, source_was_empty: bool },
}

#[derive(Default)]
pub struct Sessions {
    by_label: Mutex<HashMap<String, Arc<Session>>>,
    next_run: AtomicU64,
}

impl Sessions {
    pub fn get(&self, label: &str) -> Option<Arc<Session>> {
        self.by_label.lock().unwrap().get(label).cloned()
    }

    pub fn next_run_id(&self) -> u64 {
        self.next_run.fetch_add(1, Ordering::SeqCst)
    }

    pub fn insert(&self, label: &str, session: Session) -> Insert {
        let mut by_label = self.by_label.lock().unwrap();
        let shown_by = by_label
            .iter()
            .find(|(other, shown)| {
                *other != label && shown.jj.repo().root == session.jj.repo().root
            })
            .map(|(other, _)| other.clone());
        if let Some(by) = shown_by {
            let source_was_empty = !by_label.contains_key(label);
            return Insert::ShownElsewhere {
                by,
                source_was_empty,
            };
        }
        by_label.insert(label.to_owned(), Arc::new(session));
        Insert::Inserted
    }

    pub fn remove(&self, label: &str) {
        self.by_label.lock().unwrap().remove(label);
    }
}

#[derive(Serialize)]
pub struct RepoInfo {
    root: String,
}

pub fn repo_info(jj: &Jj) -> RepoInfo {
    RepoInfo {
        root: jj.repo().root.display().to_string(),
    }
}

pub fn open(handle: &AppHandle, label: &str, repo: Repo) -> Result<(Session, RepoInfo), String> {
    let jj = Jj::new(repo.clone());

    let store = Store::open(repo.root.join(".jj").join("jjdo").join("reviews"))?;
    store.prune(&jj.mutable_change_ids()?)?;

    let info = repo_info(&jj);
    let on_review = handle.clone();
    let review_label = label.to_owned();
    let review_watch = ReviewWatch::start(store.dir(), move |ids| {
        emit(&on_review, &review_label, "review-changed", ids);
    })?;
    let (on_op, op_label) = (handle.clone(), label.to_owned());
    let op_watch = OpWatch::start(repo, move |heads| notify_changed(&on_op, &op_label, heads))?;
    let session = Session {
        jj,
        pty: Mutex::default(),
        review: Mutex::new(store),
        focused: Arc::default(),
        _review_watch: review_watch,
        op_watch,
        watch_failure: Mutex::default(),
        workspace_watch: Mutex::default(),
    };

    Ok((session, info))
}

fn emit(handle: &AppHandle, label: &str, event: &str, payload: Vec<String>) {
    if let Err(e) = handle.emit_to(EventTarget::webview_window(label), event, payload) {
        eprintln!("cannot emit {event}: {e}");
    }
}

pub fn notify_changed(handle: &AppHandle, label: &str, heads: Vec<String>) {
    emit(handle, label, "repo-changed", heads);
}

pub fn on_focus_changed(handle: &AppHandle, label: &str, focused: bool) {
    let Some(session) = handle.state::<Sessions>().get(label) else {
        return;
    };

    session.focused.store(focused, Ordering::SeqCst);
    if focused {
        session.op_watch.check();
        ensure_watch(handle, label, &session);
    }
}

pub fn ensure_watch(handle: &AppHandle, label: &str, session: &Session) {
    let mut workspace_watch = session.workspace_watch.lock().unwrap();
    if workspace_watch
        .as_ref()
        .is_some_and(|watch| !watch.is_reliable())
    {
        return;
    }
    // cleanup first to avoid system limit contention
    *workspace_watch = None;

    let (on_edit, edit_label) = (handle.clone(), label.to_owned());
    let started = WorkspaceWatch::start(session.jj.repo(), session.focused.clone(), move || {
        emit(&on_edit, &edit_label, "working-copy-changed", Vec::new());
    });
    match started {
        Ok(watch) => {
            *workspace_watch = Some(watch);
            *session.watch_failure.lock().unwrap() = None;
        }
        Err(message) => {
            *session.watch_failure.lock().unwrap() = Some(WatchFailure {
                time: now_ms(),
                message,
            });
            notify_changed(handle, label, Vec::new());
        }
    }
}
