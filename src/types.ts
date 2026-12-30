export const Theme = {
  Light: "light",
  Dark: "dark",
} as const;
export type Theme = (typeof Theme)[keyof typeof Theme];

export interface Settings {
  theme: Theme | null;
  recentRepos: string[];
}

export interface Change {
  change_id: string;
  short: string;
  short_prefix: string;
  commit_id: string;
  parents: string[];
  desc: string;
  committed_ms: number;
  bookmarks: string[];
  unsynced_bookmarks: string[];
  tags: string[];
  unsynced_tags: string[];
  wc: boolean;
  immutable: boolean;
  divergent: boolean;
  empty: boolean;
  conflict: boolean;
}

export interface Run {
  id: number;
  command: string;
  stdout: string;
  stderr: string;
  exit_code: number | null;
  started: number;
  op_after: string[];
}

export interface Entry {
  id: string;
  time: number;
  command: string;
  gui: boolean;
  failed: boolean;
  detail: string;
}

export interface WatchFailure {
  time: number;
  message: string;
}

export interface RepoInfo {
  root: string;
}

export const FileStatus = {
  Added: "added",
  Modified: "modified",
  Deleted: "deleted",
  Renamed: "renamed",
} as const;
export type FileStatus = (typeof FileStatus)[keyof typeof FileStatus];

export const BlockKind = {
  Hunk: "hunk",
  Context: "context",
} as const;
export type BlockKind = (typeof BlockKind)[keyof typeof BlockKind];

export interface HunkBlock {
  kind: typeof BlockKind.Hunk;
  key: string;
  old: number;
  new: number;
  removed: string[];
  added: string[];
}

export interface ContextBlock {
  kind: typeof BlockKind.Context;
  old: number;
  new: number;
  lines: string[];
}

export type Block = HunkBlock | ContextBlock;

export interface FileView {
  path: string;
  old_path: string | null;
  old_mode: string | null;
  mode: string | null;
  status: FileStatus;
  binary: boolean;
  generated: boolean;
  diff_digest: string;
  blocks: Block[];
}

export type Marks = Record<string, string[]>;

export const HunkOp = {
  Keep: "keep",
  Revert: "revert",
} as const;
export type HunkOp = (typeof HunkOp)[keyof typeof HunkOp];

export interface HunkId {
  path: string;
  key: string;
}

export interface HunkRef extends HunkId {
  change: string;
  op: HunkOp;
}
