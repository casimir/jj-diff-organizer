use std::io;
use std::ops::Range;

use serde::Deserialize;
use sha2::{Digest, Sha256};

/// Unchanged lines on each side of a hunk that are part of its identity.
const KEY_CONTEXT: usize = 3;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum HunkOp {
    Keep,
    Revert,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineKind {
    Context,
    Added,
    Removed,
}

/// A line of a file diff. `text` keeps its line ending, which only the last line of a side may lack.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Line {
    pub kind: LineKind,
    pub text: String,
}

pub fn old_text(lines: &[Line]) -> String {
    side(lines, LineKind::Added)
}

pub fn new_text(lines: &[Line]) -> String {
    side(lines, LineKind::Removed)
}

fn side(lines: &[Line], other: LineKind) -> String {
    lines
        .iter()
        .filter(|l| l.kind != other)
        .map(|l| l.text.as_str())
        .collect()
}

/// Returns the range of each hunk of `lines`, a hunk being a run of changed lines.
pub fn hunk_ranges(lines: &[Line]) -> Vec<Range<usize>> {
    let mut start = 0;
    lines
        .chunk_by(|a, b| (a.kind == LineKind::Context) == (b.kind == LineKind::Context))
        .filter_map(|run| {
            let range = start..start + run.len();
            start = range.end;
            (run[0].kind != LineKind::Context).then_some(range)
        })
        .collect()
}

/// Returns the key of each hunk of `lines`, in order.
///
/// A key is a digest of the changed lines and the unchanged lines around them, which names the
/// hunk across recomputations. Twins, hunks of one file sharing a digest, get `@position`
/// appended: the number of new-side lines before the hunk, plus one.
pub fn hunk_keys(lines: &[Line]) -> Vec<String> {
    let ranges = hunk_ranges(lines);
    let digests: Vec<String> = {
        let eof_differs = is_open(lines, LineKind::Added) != is_open(lines, LineKind::Removed);
        ranges
            .iter()
            .map(|range| digest(lines, range.clone(), eof_differs))
            .collect()
    };

    digests
        .iter()
        .zip(&ranges)
        .map(|(digest, range)| {
            if digests.iter().filter(|d| *d == digest).count() == 1 {
                return digest.clone();
            }

            let position = 1 + lines[..range.start]
                .iter()
                .filter(|l| l.kind != LineKind::Removed)
                .count();
            format!("{digest}@{position}")
        })
        .collect()
}

// Whether the side opposite to `other` ends without a newline.
fn is_open(lines: &[Line], other: LineKind) -> bool {
    lines
        .iter()
        .rfind(|l| l.kind != other)
        .is_some_and(|l| !l.text.ends_with('\n'))
}

// The encoding is the one of the review marks already on disk: changing it loses them.
fn digest(lines: &[Line], hunk: Range<usize>, eof_differs: bool) -> String {
    let mut encoded = b"jayjay-review-group-v1\0".to_vec();
    encoded.extend(1u32.to_le_bytes());

    encoded.extend(b"\0payload\0");
    let of_kind = |kind| lines[hunk.clone()].iter().filter(move |l| l.kind == kind);
    let mut removed = of_kind(LineKind::Removed);
    let mut added = of_kind(LineKind::Added);
    // Removed and added lines alternate in pairs.
    loop {
        let pair = [(b'-', removed.next()), (b'+', added.next())];
        if pair.iter().all(|(_, line)| line.is_none()) {
            break;
        }
        for (sign, line) in pair {
            if let Some(line) = line {
                encoded.push(sign);
                encode_line(&mut encoded, line);
                encoded.push(u8::from(eof_differs && !line.text.ends_with('\n')));
            }
        }
    }

    let is_context = |l: &&Line| l.kind == LineKind::Context;
    let mut before: Vec<&Line> = lines[..hunk.start]
        .iter()
        .rev()
        .filter(is_context)
        .take(KEY_CONTEXT)
        .collect();
    before.reverse();
    encoded.extend(b"\0before\0");
    encode_context(&mut encoded, &before);

    let after: Vec<&Line> = lines[hunk.end..]
        .iter()
        .filter(is_context)
        .take(KEY_CONTEXT)
        .collect();
    encoded.extend(b"\0after\0");
    encode_context(&mut encoded, &after);

    hex_sha256(&encoded)
}

pub(crate) fn hex_sha256(bytes: impl AsRef<[u8]>) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn encode_context(encoded: &mut Vec<u8>, lines: &[&Line]) {
    encoded.extend((lines.len() as u32).to_le_bytes());
    for line in lines {
        encode_line(encoded, line);
    }
}

fn encode_line(encoded: &mut Vec<u8>, line: &Line) {
    let text = line.text.strip_suffix('\n').unwrap_or(&line.text);
    encoded.extend((text.len() as u32).to_le_bytes());
    encoded.extend(text.as_bytes());
}

/// Returns the old side of `lines` with only the hunk named `key` applied.
///
/// # Errors
///
/// Fails with `NotFound` when no hunk of `lines` has that key.
pub fn apply_only(lines: &[Line], key: &str) -> io::Result<String> {
    splice(lines, key, |is_target| is_target)
}

/// Returns the new side of `lines` with only the hunk named `key` reverted.
///
/// # Errors
///
/// Fails with `NotFound` when no hunk of `lines` has that key.
pub fn revert_only(lines: &[Line], key: &str) -> io::Result<String> {
    splice(lines, key, |is_target| !is_target)
}

// `takes_new` tells, for a hunk that is or isn't the one named `key`, whether to keep its new side.
fn splice(lines: &[Line], key: &str, takes_new: impl Fn(bool) -> bool) -> io::Result<String> {
    let target = hunk_keys(lines)
        .iter()
        .position(|k| k == key)
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "hunk not found: its content changed",
            )
        })?;

    let mut kinds = vec![LineKind::Context; lines.len()];
    for (index, range) in hunk_ranges(lines).into_iter().enumerate() {
        let dropped = if takes_new(index == target) {
            LineKind::Removed
        } else {
            LineKind::Added
        };
        kinds[range].fill(dropped);
    }
    Ok(lines
        .iter()
        .zip(kinds)
        .filter(|(line, dropped)| line.kind == LineKind::Context || line.kind != *dropped)
        .map(|(line, _)| line.text.as_str())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds lines from diff body lines: a sign followed by the text and its line ending.
    fn lines(body: &[&str]) -> Vec<Line> {
        body.iter()
            .map(|line| Line {
                kind: match &line[..1] {
                    " " => LineKind::Context,
                    "+" => LineKind::Added,
                    "-" => LineKind::Removed,
                    sign => panic!("unknown sign {sign:?}"),
                },
                text: line[1..].to_owned(),
            })
            .collect()
    }

    fn twins() -> Vec<Line> {
        let k = " k\n";
        lines(&[k, k, k, "-x\n", "+X\n", k, k, k, "-x\n", "+X\n", k, k, k])
    }

    // Literals recorded from the digests of the marks written by earlier versions.
    #[test]
    fn keys_match_the_marks_already_on_disk() {
        let cases: [(&[&str], &[&str]); 5] = [
            (
                &[
                    " a\n", "-b\n", "-c\n", "+B\n", "+C\n", "+X\n", "+Y\n", " d\n",
                ],
                &["d2a2d5c08db8a0724478d9a9d5b2c7d2115adb24b70f2476da8df8d95db5d825"],
            ),
            (
                &[" a\r\n", "-b\r\n", "+B\r\n", " c\r\n"],
                &["3b940f108072b6c893d37393c7e69391658b9611766133be941a29f10d63eb31"],
            ),
            (
                &[" a\n", "-b\n", "+B"],
                &["defb5987ef936072ab30ae9ff340c4b0535331036d30b6168f9cf81748862d79"],
            ),
            (
                &[" a\n", "-b", "+B"],
                &["8f802f6cc2bf43b6ee931c10a84cf90ea2a6dbd17834680570751163599738da"],
            ),
            (
                &[
                    "-a\n", "+A\n", " b\n", "-c\n", "+C\n", " d\n", "-e\n", "+E\n",
                ],
                &[
                    "917c26fc90446934098b7ec31d96c2d9741f4898090987c9efcb1d1c6f19f52b",
                    "6df5ebfbc87f1c6f89a70dadee97bfc1f9e1d62993f906b5a109cf6b0d056b0f",
                    "0bb2f22d4a8e89591086244a340becb71bea0a23a453cda81f3d14d1155ea370",
                ],
            ),
        ];

        for (body, expected) in cases {
            assert_eq!(hunk_keys(&lines(body)), expected, "{body:?}");
        }
        let digest = "edd7a769640f5ca2d9b3b35ca61ca617a4252f21ab0265e23af09faaa12263f7";
        assert_eq!(
            hunk_keys(&twins()),
            [format!("{digest}@4"), format!("{digest}@8")]
        );
    }

    #[test]
    fn one_hunk_is_applied_or_reverted_alone() {
        let diff = lines(&[
            " keep  \r\n",
            "-first\r\n",
            "+FIRST\r\n",
            " mid \r\n",
            "-second\r\n",
            "+SECOND\r\n",
            " tail",
        ]);
        let keys = hunk_keys(&diff);
        let first = "keep  \r\nFIRST\r\nmid \r\nsecond\r\ntail";
        let second = "keep  \r\nfirst\r\nmid \r\nSECOND\r\ntail";

        assert_eq!(apply_only(&diff, &keys[0]).unwrap(), first);
        assert_eq!(apply_only(&diff, &keys[1]).unwrap(), second);
        assert_eq!(revert_only(&diff, &keys[0]).unwrap(), second);
        assert_eq!(revert_only(&diff, &keys[1]).unwrap(), first);
        assert!(apply_only(&diff, "stale").is_err());
    }

    #[test]
    fn a_twin_is_told_apart_and_does_not_inherit_the_key_of_one_that_went_away() {
        let diff = twins();
        let keys = hunk_keys(&diff);
        let second_only = new_text(&diff).replacen('X', "x", 1);

        assert_eq!(apply_only(&diff, &keys[1]).unwrap(), second_only);

        let mut alone = twins();
        alone.splice(3..5, lines(&[" x\n"]));
        let after = hunk_keys(&alone);
        assert_eq!(after.len(), 1);
        assert!(!keys.contains(&after[0]));
    }
}
