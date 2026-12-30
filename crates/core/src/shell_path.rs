use std::ffi::{OsStr, OsString};
use std::os::unix::ffi::OsStringExt;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;

pub(crate) fn jj_command() -> Command {
    command("jj")
}

pub(crate) fn git_command() -> Command {
    command("git")
}

/// Runs a program, found through the login shell's `PATH`, and returns its output.
///
/// # Errors
///
/// Returns the program's error output when it fails, or why it cannot start.
pub fn run_command(
    program: &str,
    args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    dir: &Path,
) -> Result<Vec<u8>, String> {
    let out = command(program)
        .args(args)
        .current_dir(dir)
        .output()
        .map_err(|e| format!("cannot run {program}: {e}"))?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_owned())
    }
}

fn command(program: &str) -> Command {
    static PATH: OnceLock<OsString> = OnceLock::new();
    let path = PATH.get_or_init(resolve);
    let mut cmd = Command::new(program);
    cmd.env("PATH", path);
    cmd
}

fn resolve() -> OsString {
    login_shell_path().unwrap_or_else(|e| {
        eprintln!("cannot read the login shell PATH: {e}");
        std::env::var_os("PATH").unwrap_or_default()
    })
}

fn login_shell_path() -> Result<OsString, String> {
    let shell = std::env::var_os("SHELL").ok_or("SHELL is not set")?;
    let mut cmd = Command::new(&shell);
    cmd.args(["-l", "-c", r#"printf '%s\n' "$PATH""#]);
    let out = cmd.output().map_err(|e| format!("{shell:?}: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "{shell:?} exited with {}: {}",
            out.status,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }

    let stdout = String::from_utf8_lossy(&out.stdout);
    let path = stdout
        .lines()
        .last()
        .ok_or_else(|| format!("{shell:?}: no output"))?;
    Ok(OsString::from_vec(path.as_bytes().to_vec()))
}
