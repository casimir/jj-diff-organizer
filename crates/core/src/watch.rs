use std::collections::BTreeSet;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use ignore::Match;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use notify::RecursiveMode;
use notify_debouncer_full::{
    Config, DebounceEventResult, DebouncedEvent, Debouncer, NoCache, new_debouncer_opt,
};

use crate::repo::{Repo, store_git_dir};
use crate::review::change_id_of;

const OP_HEADS_DEBOUNCE: Duration = Duration::from_millis(50);
const SAFETY_NET_INTERVAL: Duration = Duration::from_secs(2);
const WORKSPACE_DEBOUNCE: Duration = Duration::from_millis(100);
const REVIEW_DEBOUNCE: Duration = Duration::from_millis(100);

type Callback = Arc<dyn Fn(Vec<String>) + Send + Sync>;
type FsDebouncer = Debouncer<notify::RecommendedWatcher, NoCache>;

/// Reports every change of the operation heads, whatever wrote it.
pub struct OpWatch {
    repo: Repo,
    last: Arc<Mutex<Vec<String>>>,
    on_change: Callback,
    stop: Option<Sender<()>>,
    timer: Option<JoinHandle<()>>,
    _debouncer: FsDebouncer,
}

impl OpWatch {
    pub fn start(
        repo: Repo,
        on_change: impl Fn(Vec<String>) + Send + Sync + 'static,
    ) -> Result<Self, String> {
        let on_change: Callback = Arc::new(on_change);
        let last = Arc::new(Mutex::new(repo.op_heads()?));

        let check = {
            let (repo, last, on_change) = (repo.clone(), last.clone(), on_change.clone());
            move || check_heads(&repo, &last, &on_change)
        };

        let on_event = check.clone();
        let debouncer = watch(
            OP_HEADS_DEBOUNCE,
            &repo.op_heads_dir(),
            RecursiveMode::NonRecursive,
            move |_| on_event(),
            || {},
        )?;

        let (stop, stopped) = mpsc::channel::<()>();
        let timer = thread::spawn(move || {
            loop {
                match stopped.recv_timeout(SAFETY_NET_INTERVAL) {
                    Err(RecvTimeoutError::Timeout) => check(),
                    _ => return,
                }
            }
        });

        Ok(Self {
            repo,
            last,
            on_change,
            stop: Some(stop),
            timer: Some(timer),
            _debouncer: debouncer,
        })
    }

    /// Re-lists the heads now; call when the window regains focus.
    pub fn check(&self) {
        check_heads(&self.repo, &self.last, &self.on_change);
    }
}

impl Drop for OpWatch {
    fn drop(&mut self) {
        drop(self.stop.take());
        if let Some(timer) = self.timer.take() {
            let _ = timer.join();
        }
    }
}

fn check_heads(repo: &Repo, last: &Mutex<Vec<String>>, on_change: &Callback) {
    let heads = match repo.op_heads() {
        Ok(heads) => heads,
        Err(e) => {
            eprintln!("op watch: {e}");
            return;
        }
    };
    let mut last = last.lock().unwrap();
    if *last != heads {
        *last = heads.clone();
        drop(last);
        on_change(heads);
    }
}

pub struct WorkspaceWatch {
    lost: Arc<AtomicBool>,
    _debouncer: FsDebouncer,
}

impl WorkspaceWatch {
    /// Starts reporting edits to the files of `repo` that jj would snapshot. Reporting can be
    /// temporarly disabled by setting active to false.
    ///
    /// # Errors
    ///
    /// Fails when the working copy cannot be watched.
    pub fn start(
        repo: &Repo,
        active: Arc<AtomicBool>,
        on_change: impl Fn() + Send + Sync + 'static,
    ) -> Result<Self, String> {
        let root = repo.root.clone();
        let git_dir = store_git_dir(&repo.repo_dir);
        let on_change = Arc::new(on_change);
        let lost = Arc::new(AtomicBool::new(false));

        let on_lost = {
            let (lost, active, on_change) = (lost.clone(), active.clone(), on_change.clone());
            move || {
                lost.store(true, Ordering::SeqCst);
                if active.load(Ordering::SeqCst) {
                    on_change();
                }
            }
        };
        let debouncer = watch(
            WORKSPACE_DEBOUNCE,
            &repo.root,
            RecursiveMode::Recursive,
            move |events| {
                if !active.load(Ordering::SeqCst) {
                    return;
                }
                let base = base_ignores(&root, git_dir.as_deref());
                if events
                    .iter()
                    .flat_map(|e| &e.paths)
                    .any(|path| !is_ignored(&root, &base, path))
                {
                    on_change();
                }
            },
            on_lost,
        )?;
        Ok(Self {
            lost,
            _debouncer: debouncer,
        })
    }

    pub fn is_reliable(&self) -> bool {
        self.lost.load(Ordering::SeqCst)
    }
}

/// Reports the change ids whose marks file was written or removed, by this app or by a sync tool.
pub struct ReviewWatch {
    _debouncer: FsDebouncer,
}

impl ReviewWatch {
    pub fn start(
        dir: &Path,
        on_change: impl Fn(Vec<String>) + Send + 'static,
    ) -> Result<Self, String> {
        let debouncer = watch(
            REVIEW_DEBOUNCE,
            dir,
            RecursiveMode::NonRecursive,
            move |events| {
                let ids: BTreeSet<String> = events
                    .iter()
                    .flat_map(|e| &e.paths)
                    .filter_map(|path| change_id_of(path))
                    .collect();
                if !ids.is_empty() {
                    on_change(ids.into_iter().collect());
                }
            },
            || {},
        )?;
        Ok(Self {
            _debouncer: debouncer,
        })
    }
}

fn watch(
    timeout: Duration,
    path: &Path,
    mode: RecursiveMode,
    on_events: impl Fn(Vec<DebouncedEvent>) + Send + 'static,
    on_lost: impl Fn() + Send + 'static,
) -> Result<FsDebouncer, String> {
    let on_result = move |res: DebounceEventResult| match res {
        Ok(events) => {
            if events.iter().any(|e| e.need_rescan()) {
                on_lost();
            }
            on_events(events);
        }
        Err(errors) => {
            errors.iter().for_each(|e| eprintln!("watch: {e}"));
            on_lost();
        }
    };
    let config = Config::default().with_timeout(timeout);
    let mut debouncer =
        new_debouncer_opt(config, on_result, NoCache::new()).map_err(|e| e.to_string())?;
    debouncer.watch(path, mode).map_err(|e| e.to_string())?;
    Ok(debouncer)
}

/// The ignore rules jj applies below the working copy's `.gitignore` files, weakest first.
fn base_ignores(root: &Path, git_dir: Option<&Path>) -> Vec<Gitignore> {
    // Looks up `core.excludesFile` and its default the way git does.
    let (global, error) = GitignoreBuilder::new(root).build_global();
    if let Some(e) = error {
        eprintln!("global gitignore: {e}");
    }
    let mut ignores = vec![global];

    if let Some(exclude) = git_dir.map(|dir| dir.join("info").join("exclude"))
        && exclude.is_file()
    {
        let mut builder = GitignoreBuilder::new(root);
        if let Some(e) = builder.add(&exclude) {
            eprintln!("{}: {e}", exclude.display());
        }
        match builder.build() {
            Ok(matcher) => ignores.push(matcher),
            Err(e) => eprintln!("{}: {e}", exclude.display()),
        }
    }
    ignores
}

fn is_ignored(root: &Path, base: &[Gitignore], path: &Path) -> bool {
    let Ok(rel) = path.strip_prefix(root) else {
        return false;
    };
    if rel.starts_with(".jj") || rel.starts_with(".git") {
        return true;
    }
    let mut matchers = base.to_vec();
    matchers.push(Gitignore::new(root.join(".gitignore")).0);
    let mut current = root.to_path_buf();
    let mut components = rel.components().peekable();
    while let Some(component) = components.next() {
        current.push(component);
        let is_dir = components.peek().is_some() || current.is_dir();
        let mut ignored = false;
        for gitignore in &matchers {
            match gitignore.matched(&current, is_dir) {
                Match::Ignore(_) => ignored = true,
                Match::Whitelist(_) => ignored = false,
                Match::None => {}
            }
        }
        if ignored {
            return true;
        }
        if is_dir {
            matchers.push(Gitignore::new(current.join(".gitignore")).0);
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn nested_gitignore_files_override_their_ancestors() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::create_dir_all(root.join("target/debug")).unwrap();
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join(".gitignore"), "target\n*.log\n").unwrap();
        fs::write(root.join("sub/.gitignore"), "!keep.log\n").unwrap();

        assert!(is_ignored(root, &[], &root.join("target/debug/out.o")));
        assert!(is_ignored(root, &[], &root.join("a.log")));
        assert!(is_ignored(root, &[], &root.join(".git/index")));
        assert!(is_ignored(root, &[], &root.join(".jj/repo/op_heads")));
        assert!(!is_ignored(root, &[], &root.join("src.rs")));
        assert!(!is_ignored(root, &[], &root.join("sub/keep.log")));
        assert!(is_ignored(root, &[], &root.join("sub/other.log")));

        fs::write(root.join("target/.gitignore"), "!debug\n").unwrap();
        assert!(is_ignored(root, &[], &root.join("target/debug/out.o")));
    }

    #[test]
    fn info_exclude_ranks_below_gitignore_files() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("work");
        let git_dir = tmp.path().join("git");
        fs::create_dir_all(git_dir.join("info")).unwrap();
        fs::create_dir_all(&root).unwrap();
        fs::write(git_dir.join("info/exclude"), "*.tmp\n/scratch\n").unwrap();
        fs::write(root.join(".gitignore"), "!keep.tmp\n").unwrap();

        let base = base_ignores(&root, Some(&git_dir));

        assert!(is_ignored(&root, &base, &root.join("sub/a.tmp")));
        assert!(is_ignored(&root, &base, &root.join("scratch/a")));
        assert!(!is_ignored(&root, &base, &root.join("keep.tmp")));
    }
}
