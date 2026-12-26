//! Stand-in for the app binary as a jj diff editor, for tests.
use std::process::ExitCode;

use jjdo_core::hunk_tool::try_run;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    try_run(&args).unwrap_or_else(|| {
        eprintln!("usage: hunk-probe apply-hunk <right> <path> <expected> <edited>");
        ExitCode::from(2)
    })
}
