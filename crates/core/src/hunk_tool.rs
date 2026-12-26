//! Moves or reverts one hunk through jj's diff editor protocol: the edited file is prepared from
//! the diff, then the app runs as the tool that jj calls to put it in place.

use std::fs;
use std::io;
use std::path::Path;
use std::process::ExitCode;

use serde::Deserialize;
use tempfile::TempDir;

use crate::hunk::{HunkOp, apply_only, new_text, revert_only};
use crate::jj::Jj;

/// Name of the diff editor that a prepared hunk defines for a single run.
pub const HUNK_TOOL: &str = "jjdo-hunk";

const COMMAND: &str = "apply-hunk";

/// A hunk of a change's diff and what to do with it.
#[derive(Debug, Deserialize)]
pub struct HunkRef {
    pub change: String,
    pub op: HunkOp,
    pub path: String,
    pub key: String,
}

/// A hunk ready for jj to apply. Its files are deleted when this value is dropped.
#[derive(Debug)]
pub struct PreparedHunk {
    _dir: TempDir,
    config: Vec<String>,
}

impl PreparedHunk {
    /// Returns the jj arguments defining [`HUNK_TOOL`].
    pub fn config(&self) -> &[String] {
        &self.config
    }
}

/// Prepares the edit that `hunk` asks for. `exe` is a program that hands its arguments to
/// [`try_run`].
///
/// # Errors
///
/// Fails when the diff cannot be read or no longer has that hunk, or the files cannot be written.
pub fn prepare(jj: &Jj, exe: &Path, hunk: &HunkRef) -> Result<PreparedHunk, String> {
    let pair = jj
        .diff(&hunk.change)?
        .pairs
        .into_iter()
        .find(|p| p.path == hunk.path && !p.binary)
        .ok_or_else(|| format!("no text change left in {}", hunk.path))?;
    let edited = match hunk.op {
        HunkOp::Keep => apply_only(&pair.lines, &hunk.key),
        HunkOp::Revert => revert_only(&pair.lines, &hunk.key),
    }
    .map_err(|e| e.to_string())?;

    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let expected_file = dir.path().join("expected");
    let edited_file = dir.path().join("edited");
    fs::write(&expected_file, new_text(&pair.lines)).map_err(|e| e.to_string())?;
    fs::write(&edited_file, edited).map_err(|e| e.to_string())?;

    let toml_str = |s: &str| serde_json::to_string(s).expect("a string always serializes");
    let edit_args = [
        COMMAND,
        "$right",
        &hunk.path,
        &expected_file.to_string_lossy(),
        &edited_file.to_string_lossy(),
    ]
    .map(toml_str)
    .join(",");
    let program = toml_str(&exe.to_string_lossy());
    let config = vec![
        "--config".into(),
        format!("merge-tools.{HUNK_TOOL}.program={program}"),
        "--config".into(),
        format!("merge-tools.{HUNK_TOOL}.edit-args=[{edit_args}]"),
    ];
    Ok(PreparedHunk { _dir: dir, config })
}

/// Runs the diff editor when `args` is its command, as jj calls it.
pub fn try_run(args: &[String]) -> Option<ExitCode> {
    let (command, rest) = args.split_first()?;
    if command != COMMAND {
        return None;
    }

    let [right, path, expected, edited] = rest else {
        eprintln!("usage: {COMMAND} <right> <path> <expected> <edited>");
        return Some(ExitCode::from(2));
    };
    let target = Path::new(right).join(path);
    Some(
        match replace(&target, Path::new(expected), Path::new(edited)) {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => {
                eprintln!("{COMMAND}: {e}");
                ExitCode::FAILURE
            }
        },
    )
}

fn replace(target: &Path, expected: &Path, edited: &Path) -> io::Result<()> {
    if fs::read(target)? != fs::read(expected)? {
        return Err(io::Error::other("the file changed since its diff was read"));
    }
    fs::write(target, fs::read(edited)?)
}
