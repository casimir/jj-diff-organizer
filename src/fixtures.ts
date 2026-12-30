import { BlockKind, FileStatus, type Change, type FileView } from "@/types";

export function change(id: string, overrides: Partial<Change> = {}): Change {
  return {
    change_id: id,
    short: id,
    short_prefix: id,
    commit_id: id,
    parents: [],
    desc: id,
    committed_ms: 0,
    bookmarks: [],
    unsynced_bookmarks: [],
    tags: [],
    unsynced_tags: [],
    wc: false,
    immutable: false,
    divergent: false,
    empty: false,
    conflict: false,
    ...overrides,
  };
}

export const logOf = (changes: Change[]) =>
  changes.map((c) => JSON.stringify({ ...c, committed_ms: String(c.committed_ms) })).join("\n");

export function file(path: string, keys: string[], overrides: Partial<FileView> = {}): FileView {
  const blocks = keys.map((key) => ({ kind: BlockKind.Hunk, key, old: 1, new: 1, removed: [], added: [] }));
  return {
    path,
    old_path: null,
    old_mode: null,
    mode: null,
    status: FileStatus.Modified,
    binary: false,
    generated: false,
    diff_digest: keys.join(),
    blocks,
    ...overrides,
  };
}
