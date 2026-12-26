use crate::hunk::{Line, LineKind, hex_sha256, hunk_keys, hunk_ranges};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Added,
    Modified,
    Deleted,
    Renamed,
}

#[derive(Debug, PartialEq, Eq)]
pub struct FilePair {
    pub path: String,
    pub old_path: Option<String>,
    pub status: Status,
    pub lines: Vec<Line>,
    pub binary: bool,
    pub blob: Option<String>,
    pub old_mode: Option<String>,
    pub mode: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct FileView {
    pub path: String,
    pub old_path: Option<String>,
    pub old_mode: Option<String>,
    pub mode: Option<String>,
    pub status: Status,
    pub binary: bool,
    pub generated: bool,
    pub diff_digest: String,
    pub blocks: Vec<Block>,
}

/// A run of unchanged lines, or a hunk. `old` and `new` number the first line of each side, and
/// lines come without their ending.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Block {
    Hunk {
        key: String,
        old: u32,
        new: u32,
        removed: Vec<String>,
        added: Vec<String>,
    },
    Context {
        old: u32,
        new: u32,
        lines: Vec<String>,
    },
}

/// Parses `jj diff --git --context <huge>` output: one hunk per file holding both sides.
pub fn parse_git_diff(out: &[u8]) -> Vec<FilePair> {
    let mut starts = Vec::new();
    let mut pos = 0;
    for line in out.split_inclusive(|&b| b == b'\n') {
        if line.starts_with(b"diff --git ") {
            starts.push(pos);
        }
        pos += line.len();
    }
    starts.push(out.len());
    starts
        .windows(2)
        .map(|w| parse_section(&out[w[0]..w[1]]))
        .collect()
}

fn parse_section(section: &[u8]) -> FilePair {
    let text = String::from_utf8_lossy(section);
    let mut lines = text.split('\n');
    let header = lines.next().unwrap_or_default();
    let path = header
        .strip_prefix("diff --git a/")
        .and_then(|rest| rest.rsplit_once(" b/"))
        .map_or_else(|| header.to_owned(), |(_, new)| new.to_owned());

    let mut pair = FilePair {
        path,
        old_path: None,
        status: Status::Modified,
        lines: Vec::new(),
        binary: std::str::from_utf8(section).is_err(),
        blob: None,
        old_mode: None,
        mode: None,
    };
    let mut in_hunk = false;
    for line in lines {
        if in_hunk {
            let kind = match line.chars().next() {
                Some(' ') => LineKind::Context,
                Some('-') => LineKind::Removed,
                Some('+') => LineKind::Added,
                Some('\\') => {
                    if let Some(last) = pair.lines.last_mut() {
                        last.text.pop();
                    }
                    continue;
                }
                _ => continue,
            };
            pair.lines.push(Line {
                kind,
                text: format!("{}\n", &line[1..]),
            });
        } else if line.starts_with("@@") {
            in_hunk = true;
        } else if let Some(mode) = line.strip_prefix("old mode ") {
            pair.old_mode = Some(mode.to_owned());
        } else if let Some(mode) = line.strip_prefix("new mode ") {
            pair.mode = Some(mode.to_owned());
        } else if line.starts_with("new file mode") {
            pair.status = Status::Added;
        } else if line.starts_with("deleted file mode") {
            pair.status = Status::Deleted;
        } else if let Some(from) = line.strip_prefix("rename from ") {
            pair.old_path = Some(from.to_owned());
        } else if let Some(to) = line.strip_prefix("rename to ") {
            pair.status = Status::Renamed;
            pair.path = to.to_owned();
        } else if let Some(from) = line.strip_prefix("copy from ") {
            pair.old_path = Some(from.to_owned());
        } else if let Some(to) = line.strip_prefix("copy to ") {
            pair.status = Status::Added;
            pair.path = to.to_owned();
        } else if let Some(ids) = line.strip_prefix("index ") {
            pair.blob = ids
                .split_whitespace()
                .next()
                .and_then(|range| range.split_once(".."))
                .map(|(_, new)| new.to_owned());
        } else if line.starts_with("Binary files ") {
            pair.binary = true;
        }
    }
    if pair.binary {
        pair.lines.clear();
    }
    // A copy is shown as fully added.
    if pair.status == Status::Added {
        pair.lines.retain(|l| l.kind != LineKind::Removed);
        for line in &mut pair.lines {
            line.kind = LineKind::Added;
        }
    }
    pair
}

/// Returns the key of the only hunk of a file whose change has no content lines: a digest of
/// what the change consists of, so any other metadata change of that file gets another key.
fn metadata_key(pair: &FilePair) -> String {
    let status = match pair.status {
        Status::Added => "added",
        Status::Modified => "modified",
        Status::Deleted => "deleted",
        Status::Renamed => "renamed",
    };
    let fields = [
        status,
        pair.old_path.as_deref().unwrap_or_default(),
        pair.old_mode.as_deref().unwrap_or_default(),
        pair.mode.as_deref().unwrap_or_default(),
    ];
    hex_sha256(fields.join("\0"))
}

fn diff_digest(lines: &[Line]) -> String {
    let mut encoded = Vec::new();
    for line in lines {
        encoded.push(match line.kind {
            LineKind::Context => b' ',
            LineKind::Added => b'+',
            LineKind::Removed => b'-',
        });
        encoded.extend((line.text.len() as u64).to_le_bytes());
        encoded.extend(line.text.as_bytes());
    }
    hex_sha256(encoded)
}

pub fn file_view(pair: FilePair, generated: bool) -> FileView {
    let mut blocks = if pair.binary {
        pair.blob.clone().map(empty_hunk).into_iter().collect()
    } else {
        blocks(&pair.lines)
    };
    if !pair.binary && !blocks.iter().any(|b| matches!(b, Block::Hunk { .. })) {
        blocks.push(empty_hunk(metadata_key(&pair)));
    }

    FileView {
        path: pair.path,
        old_path: pair.old_path,
        old_mode: pair.old_mode,
        mode: pair.mode,
        status: pair.status,
        binary: pair.binary,
        generated,
        diff_digest: diff_digest(&pair.lines),
        blocks,
    }
}

fn empty_hunk(key: String) -> Block {
    Block::Hunk {
        key,
        old: 1,
        new: 1,
        removed: Vec::new(),
        added: Vec::new(),
    }
}

fn blocks(lines: &[Line]) -> Vec<Block> {
    let mut blocks = Vec::new();
    let (mut old, mut new) = (1, 1);
    let mut done = 0;
    for (range, key) in hunk_ranges(lines).into_iter().zip(hunk_keys(lines)) {
        let before = texts(&lines[done..range.start], LineKind::Context);
        if !before.is_empty() {
            let count = before.len() as u32;
            blocks.push(Block::Context {
                old,
                new,
                lines: before,
            });
            old += count;
            new += count;
        }

        done = range.end;
        let removed = texts(&lines[range.clone()], LineKind::Removed);
        let added = texts(&lines[range], LineKind::Added);
        let (removed_count, added_count) = (removed.len() as u32, added.len() as u32);
        blocks.push(Block::Hunk {
            key,
            old,
            new,
            removed,
            added,
        });
        old += removed_count;
        new += added_count;
    }

    let rest = texts(&lines[done..], LineKind::Context);
    if !rest.is_empty() {
        blocks.push(Block::Context {
            old,
            new,
            lines: rest,
        });
    }
    blocks
}

fn texts(lines: &[Line], kind: LineKind) -> Vec<String> {
    lines
        .iter()
        .filter(|l| l.kind == kind)
        .map(|l| {
            let text = l.text.strip_suffix('\n').unwrap_or(&l.text);
            text.strip_suffix('\r').unwrap_or(text).to_owned()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hunk::{new_text, old_text};

    #[test]
    fn blocks_number_their_lines_and_drop_line_endings() {
        let git = b"diff --git a/a b/a\n@@ -1,4 +1,5 @@\n a\r\n-b\n+B\n+C\n d\n-e\n\\ No newline at end of file\n+E\n";

        let view = file_view(parse_git_diff(git).remove(0), false);

        let shape: Vec<(u32, u32, usize, usize)> = view
            .blocks
            .iter()
            .map(|b| match b {
                Block::Context { old, new, lines } => (*old, *new, lines.len(), lines.len()),
                Block::Hunk {
                    old,
                    new,
                    removed,
                    added,
                    ..
                } => (*old, *new, removed.len(), added.len()),
            })
            .collect();
        assert_eq!(
            shape,
            [(1, 1, 1, 1), (2, 2, 1, 2), (3, 4, 1, 1), (4, 5, 1, 1)]
        );
        assert!(matches!(&view.blocks[0], Block::Context { lines, .. } if lines == &["a"]));
    }

    fn only_hunk_key(git: &[u8]) -> String {
        let pairs = parse_git_diff(git);
        assert_eq!(pairs.len(), 1);
        let view = file_view(pairs.into_iter().next().unwrap(), false);
        match &view.blocks[..] {
            [
                Block::Hunk {
                    key,
                    removed,
                    added,
                    ..
                },
            ] => {
                assert!(removed.is_empty() && added.is_empty());
                key.clone()
            }
            blocks => panic!("expected one hunk without lines, got {blocks:?}"),
        }
    }

    #[test]
    fn a_change_without_content_is_one_hunk_without_lines_keyed_by_the_change() {
        let rename = b"diff --git a/r.txt b/r2.txt\nrename from r.txt\nrename to r2.txt\n";
        let chmod = b"diff --git a/m.txt b/m.txt\nold mode 100644\nnew mode 100755\n";
        let unchmod = b"diff --git a/m.txt b/m.txt\nold mode 100755\nnew mode 100644\n";
        let empty =
            b"diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0000000000..e69de29bb2\n";

        let keys = [&rename[..], &chmod[..], &unchmod[..], &empty[..]].map(only_hunk_key);

        for (i, key) in keys.iter().enumerate() {
            assert!(keys[i + 1..].iter().all(|other| other != key));
        }
    }

    #[test]
    fn the_digest_identifies_the_lines() {
        let digest = |body: &str| {
            let git = format!("diff --git a/a b/a\n@@ -1,6 +1,6 @@\n{body}");
            file_view(parse_git_diff(git.as_bytes()).remove(0), false).diff_digest
        };
        let body = " a\n b\n c\n d\n e\n-f\n+F\n";

        assert_eq!(digest(body), digest(body));
        assert_ne!(digest(body), digest(&body.replace(" a\n", " A\n")));
        assert_ne!(digest(body), digest(&body.replace(" a\n", "+a\n")));
    }

    #[test]
    fn a_mode_change_is_parsed() {
        let git = b"diff --git a/m.txt b/m.txt\nold mode 100644\nnew mode 100755\n";

        let pair = parse_git_diff(git).remove(0);

        assert_eq!(pair.old_mode.as_deref(), Some("100644"));
        assert_eq!(pair.mode.as_deref(), Some("100755"));
    }

    #[test]
    fn a_copy_is_an_addition_that_remembers_its_source() {
        let git = b"diff --git a/src.txt b/copy.txt\ncopy from src.txt\ncopy to copy.txt\nindex 1..2 100644\n--- a/src.txt\n+++ b/copy.txt\n@@ -1,2 +1,3 @@\n a\n+b\n c\n";

        let pairs = parse_git_diff(git);

        assert_eq!(pairs.len(), 1);
        let pair = &pairs[0];
        assert_eq!(pair.path, "copy.txt");
        assert_eq!(pair.old_path.as_deref(), Some("src.txt"));
        assert_eq!(pair.status, Status::Added);
        assert_eq!(old_text(&pair.lines), "");
        assert_eq!(new_text(&pair.lines), "a\nb\nc\n");
    }
}
