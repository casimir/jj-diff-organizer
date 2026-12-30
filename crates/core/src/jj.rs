use std::collections::BTreeSet;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::diff::{FilePair, parse_git_diff};
use crate::repo::Repo;
use crate::shell_path::{jj_command, run_command};

/// More context than any file has lines, so each file's hunk holds both of its sides.
const FULL_CONTEXT: &str = "1000000000";

/// A jj invocation made by the app itself, as opposed to one typed in the shell.
#[derive(Debug, Serialize, Deserialize)]
pub struct Run {
    pub id: u64,
    pub command: String,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub started: u64,
    pub op_after: Vec<String>,
}

/// Unused config that `Jj::run` passes so jj records it in the operation's `args`.
pub const GUI_MARKER: &str = "jjdo.gui=true";

/// Flags of a read that neither records the working copy nor merges divergent operations.
const READ_FLAGS: [&str; 4] = [
    "--color=never",
    "--no-pager",
    "--at-op=@",
    "--ignore-working-copy",
];

/// A change's diff with the commit it was read from.
#[derive(Debug)]
pub struct ChangeDiff {
    pub commit_id: String,
    pub pairs: Vec<FilePair>,
}

#[derive(Debug)]
pub struct Jj {
    repo: Repo,
}

impl Jj {
    pub fn new(repo: Repo) -> Self {
        Self { repo }
    }

    pub fn repo(&self) -> &Repo {
        &self.repo
    }

    /// Runs jj and records the result. `config` holds `--config` arguments that jj gets
    /// but the recorded command leaves out.
    pub fn run(&self, id: u64, args: &[String], config: &[String]) -> Run {
        let started = now_ms();
        let out = jj_command()
            .current_dir(&self.repo.root)
            .args(["--color=never", "--no-pager"])
            .args(["--config", GUI_MARKER])
            .args(config)
            .args(args)
            .output();
        let (stdout, mut stderr, exit_code) = match out {
            Ok(o) => (
                String::from_utf8_lossy(&o.stdout).into_owned(),
                String::from_utf8_lossy(&o.stderr).into_owned(),
                o.status.code(),
            ),
            Err(e) => (String::new(), format!("cannot run jj: {e}"), None),
        };
        let op_after = self.repo.op_heads().unwrap_or_else(|e| {
            stderr.push_str(&format!("cannot read operation heads: {e}\n"));
            Vec::new()
        });
        Run {
            id,
            command: display_command(args),
            stdout,
            stderr,
            exit_code,
            started,
            op_after,
        }
    }

    pub fn mutable_change_ids(&self) -> Result<BTreeSet<String>, String> {
        let out = self.read(&[
            "log",
            "--no-graph",
            "-r",
            "mutable()",
            "-T",
            r#"change_id ++ "\n""#,
        ])?;
        Ok(out.lines().map(str::to_owned).collect())
    }

    pub fn diff(&self, rev: &str) -> Result<ChangeDiff, String> {
        let out = self.read_bytes(&[
            "log",
            "--no-graph",
            "--revisions",
            rev,
            "--template",
            r#"commit_id ++ "\n""#,
            "--git",
            "--context",
            FULL_CONTEXT,
        ])?;
        let end = out
            .iter()
            .position(|&b| b == b'\n')
            .ok_or_else(|| format!("no commit for {rev}"))?;
        Ok(ChangeDiff {
            commit_id: String::from_utf8_lossy(&out[..end]).into_owned(),
            pairs: parse_git_diff(&out[end + 1..]),
        })
    }

    fn read(&self, args: &[&str]) -> Result<String, String> {
        self.read_bytes(args)
            .map(|out| String::from_utf8_lossy(&out).into_owned())
    }

    fn read_bytes(&self, args: &[&str]) -> Result<Vec<u8>, String> {
        run_command("jj", READ_FLAGS.iter().chain(args), &self.repo.root)
    }
}

pub fn now_ms() -> u64 {
    let since_epoch = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("the clock is after 1970");
    u64::try_from(since_epoch.as_millis()).expect("the clock is within u64 milliseconds")
}

pub fn display_command(args: &[String]) -> String {
    let quoted: Vec<String> = args.iter().map(|a| shell_quote(a)).collect();
    format!("jj {}", quoted.join(" "))
}

fn shell_quote(arg: &str) -> String {
    let plain = !arg.is_empty()
        && arg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_./:=@+,%".contains(c));
    if plain {
        arg.to_owned()
    } else {
        format!("'{}'", arg.replace('\'', r"'\''"))
    }
}
