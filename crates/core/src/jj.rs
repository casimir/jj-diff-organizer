use std::collections::BTreeSet;
use std::path::Path;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::diff::{FilePair, parse_git_diff};
use crate::hunk::HunkOp;
use crate::repo::Repo;
use crate::shell_path::jj_command;

/// Name of the diff editor that `hunk_tool_config` defines for a single run.
pub const HUNK_TOOL: &str = "jjdo-hunk";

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

impl Run {
    pub fn failed(&self) -> bool {
        self.exit_code != Some(0)
    }
}

fn ms_from_str<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    let s = String::deserialize(d)?;
    s.parse().map_err(serde::de::Error::custom)
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Change {
    pub change_id: String,
    pub short: String,
    pub short_prefix: String,
    pub commit_id: String,
    pub parents: Vec<String>,
    pub desc: String,
    #[serde(deserialize_with = "ms_from_str")]
    pub committed_ms: u64,
    pub bookmarks: Vec<String>,
    pub unsynced_bookmarks: Vec<String>,
    pub tags: Vec<String>,
    pub unsynced_tags: Vec<String>,
    pub wc: bool,
    pub immutable: bool,
    pub divergent: bool,
    pub empty: bool,
    pub conflict: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Op {
    pub id: String,
    pub description: String,
    pub is_snapshot: bool,
    #[serde(skip_deserializing)]
    pub start_ms: u64,
    pub attributes: OpAttributes,
}

#[derive(Deserialize)]
struct OpLine {
    op: Op,
    start_ms: String,
}

const OP_TEMPLATE: &str = r#""{\"op\":" ++ json(self) ++ ",\"start_ms\":\"" ++ self.time().start().format("%s%3f") ++ "\"}\n""#;

#[derive(Debug, Clone, Default, Deserialize)]
pub struct OpAttributes {
    #[serde(default)]
    pub args: String,
}

impl Op {
    pub fn from_gui(&self) -> bool {
        self.attributes.args.contains(GUI_MARKER)
    }

    /// The op with the marker removed from its recorded command, as jj quotes it.
    pub fn without_marker(mut self) -> Self {
        self.attributes.args = self
            .attributes
            .args
            .replace(&format!(" --config '{GUI_MARKER}'"), "");
        self
    }
}

const CHANGE_TEMPLATE: &str = r#"json({
  "change_id" => stringify(change_id ++ if(divergent, "/" ++ change_offset)),
  "short" => stringify(change_id.short(8) ++ if(divergent, "/" ++ change_offset)),
  "short_prefix" => change_id.shortest(8).prefix(),
  "commit_id" => commit_id,
  "parents" => parents.map(|p| p.commit_id()),
  "desc" => description.first_line(),
  "committed_ms" => committer.timestamp().format("%s%3f"),
  "bookmarks" => local_bookmarks.map(|b| b.name()),
  "unsynced_bookmarks" => local_bookmarks.filter(|b| !b.synced()).map(|b| b.name()),
  "tags" => local_tags.map(|t| t.name()),
  "unsynced_tags" => local_tags.filter(|t| !t.synced()).map(|t| t.name()),
  "wc" => current_working_copy,
  "immutable" => immutable,
  "divergent" => divergent,
  "empty" => empty,
  "conflict" => conflict,
}) ++ "\n""#;

/// Unused config that `Jj::run` passes so jj records it in the operation's `args`.
pub const GUI_MARKER: &str = "jjdo.gui=true";

/// Flags of a read that records the working copy but never merges divergent operations.
const SNAPSHOT_FLAGS: [&str; 3] = ["--color=never", "--no-pager", "--at-op=@"];

const READ_FLAGS: [&str; 4] = {
    let [color, pager, at_op] = SNAPSHOT_FLAGS;
    [color, pager, at_op, "--ignore-working-copy"]
};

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
        let out = self
            .command(&["--color=never", "--no-pager"])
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

    pub fn default_revset(&self) -> Result<String, String> {
        self.read(
            &["--ignore-working-copy"],
            &["config", "get", "revsets.log"],
        )
        .map(|s| s.trim().to_owned())
    }

    /// Returns the changes of `revset`. `snapshot` records the working copy first.
    ///
    /// # Errors
    ///
    /// Fails when jj does, including on divergent operation heads.
    pub fn graph(&self, revset: &str, snapshot: bool) -> Result<Vec<Change>, String> {
        let flags: &[&str] = if snapshot {
            &SNAPSHOT_FLAGS
        } else {
            &READ_FLAGS
        };
        let out = self.read(
            flags,
            &["log", "--revision", revset, "--template", CHANGE_TEMPLATE],
        )?;
        // Graph mode orders changes by branch like the CLI; drop the glyph columns.
        parse_lines(out.lines().filter_map(|l| l.find('{').map(|i| &l[i..])))
    }

    pub fn successors(&self, revset: &str, change_id: &str) -> Result<Vec<String>, String> {
        if !change_id.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(format!("invalid change id: {change_id}"));
        }
        let template = format!(
            r#"if(stringify(commit.change_id()) != "{change_id}" && predecessors.any(|p| stringify(p.change_id()) == "{change_id}"), commit.change_id() ++ "\n")"#
        );
        let out = self.read(
            &READ_FLAGS,
            &[
                "evolog",
                "--revisions",
                revset,
                "--no-graph",
                "--template",
                &template,
            ],
        )?;
        Ok(out
            .lines()
            .map(str::to_owned)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect())
    }

    pub fn mutable_change_ids(&self) -> Result<BTreeSet<String>, String> {
        let out = self.read(
            &READ_FLAGS,
            &[
                "log",
                "--no-graph",
                "-r",
                "mutable()",
                "-T",
                r#"change_id ++ "\n""#,
            ],
        )?;
        Ok(out.lines().map(str::to_owned).collect())
    }

    pub fn op_log(&self, limit: usize) -> Result<Vec<Op>, String> {
        let limit = limit.to_string();
        let out = self.read(
            &READ_FLAGS,
            &[
                "op",
                "log",
                "--no-graph",
                "--limit",
                &limit,
                "--template",
                OP_TEMPLATE,
            ],
        )?;
        parse_lines::<OpLine>(out.lines())?
            .into_iter()
            .map(|l| {
                let start_ms = l
                    .start_ms
                    .parse()
                    .map_err(|e| format!("bad op time {}: {e}", l.start_ms))?;
                Ok(Op { start_ms, ..l.op })
            })
            .collect()
    }

    pub fn diff(&self, rev: &str) -> Result<ChangeDiff, String> {
        let out = self.read_bytes(
            &READ_FLAGS,
            &[
                "log",
                "--no-graph",
                "--revisions",
                rev,
                "--template",
                r#"commit_id ++ "\n""#,
                "--git",
                "--context",
                FULL_CONTEXT,
            ],
        )?;
        let end = out
            .iter()
            .position(|&b| b == b'\n')
            .ok_or_else(|| format!("no commit for {rev}"))?;
        Ok(ChangeDiff {
            commit_id: String::from_utf8_lossy(&out[..end]).into_owned(),
            pairs: parse_git_diff(&out[end + 1..]),
        })
    }

    fn command(&self, flags: &[&str]) -> Command {
        let mut cmd = jj_command();
        cmd.args(flags).current_dir(&self.repo.root);
        cmd
    }

    fn read(&self, flags: &[&str], args: &[&str]) -> Result<String, String> {
        self.read_bytes(flags, args)
            .map(|out| String::from_utf8_lossy(&out).into_owned())
    }

    fn read_bytes(&self, flags: &[&str], args: &[&str]) -> Result<Vec<u8>, String> {
        let out = self
            .command(flags)
            .args(args)
            .output()
            .map_err(|e| format!("cannot run jj: {e}"))?;
        if out.status.success() {
            Ok(out.stdout)
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_owned())
        }
    }
}

fn parse_lines<'a, T: DeserializeOwned>(
    lines: impl IntoIterator<Item = &'a str>,
) -> Result<Vec<T>, String> {
    lines
        .into_iter()
        .map(|l| serde_json::from_str(l).map_err(|e| format!("bad jj output: {e}: {l}")))
        .collect()
}

pub fn hunk_tool_config(exe: &Path, op: HunkOp, path: &str, key: &str) -> Vec<String> {
    let toml_str = |s: &str| serde_json::to_string(s).expect("a string always serializes");
    let edit_args = [op.command(), "$left", "$right", path, key]
        .map(toml_str)
        .join(",");
    vec![
        "--config".into(),
        format!(
            "merge-tools.{HUNK_TOOL}.program={}",
            toml_str(&exe.to_string_lossy())
        ),
        "--config".into(),
        format!("merge-tools.{HUNK_TOOL}.edit-args=[{edit_args}]"),
    ]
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
