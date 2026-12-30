import { errorMessage } from "@/error";

export const HUNK_TOOL = "jjdo-hunk";

/** No-op config key used to mark commands run from the GUI. */
export const GUI_MARKER = "jjdo.gui=true";

/** Flags of a read that snapshots the working copy. By design it doesn't work with a divergent @. */
export const SNAPSHOT_FLAGS = ["--color=never", "--no-pager", "--at-op=@"];

/** Flags of a read that doesn't snapshot the working copy. */
export const READ_FLAGS = [...SNAPSHOT_FLAGS, "--ignore-working-copy"];

export function parseJsonLine<T>(line: string): T {
  try {
    return JSON.parse(line) as T;
  } catch (e) {
    throw new Error(`bad jj output: ${errorMessage(e)}: ${line}`);
  }
}

const SAFE_PATH = /^[A-Za-z0-9_./-]+$/;

export function filesetPath(path: string): string {
  return SAFE_PATH.test(path) ? path : `root-file:"${path.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** A renamed file moves as a whole: both its old and new paths. */
export function filesetPaths({ path, renamedFrom }: { path: string; renamedFrom: string | null }): string[] {
  return (renamedFrom ? [renamedFrom, path] : [path]).map(filesetPath);
}

const PLAIN = /^[A-Za-z0-9\-_./:=@+,%]+$/;

export function shellQuote(arg: string): string {
  return PLAIN.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

export function displayCommand(args: string[]): string {
  return ["jj", ...args.map(shellQuote)].join(" ");
}
