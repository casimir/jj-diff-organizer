import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { load } from "@tauri-apps/plugin-store";

import type { Change, Entry, FileView, HunkRef, Marks, RepoInfo, Run, Settings } from "@/types";

export const startDir = () => invoke<string | null>("start_dir");
export const currentRepo = () => invoke<RepoInfo | null>("current_repo");
export const openRepo = (path: string) => invoke<RepoInfo>("open_repo", { path });
export const graph = (revset: string, snapshot: boolean) => invoke<Change[]>("graph", { revset, snapshot });
export const successors = (changeId: string) => invoke<string[]>("successors", { changeId });
export const show = (changeId: string) => invoke<FileView[]>("show", { changeId });
export const marks = (changeId: string) => invoke<Marks>("marks", { changeId });
export const reviewSetHunk = (changeId: string, path: string, key: string, reviewed: boolean, shownKeys: string[]) =>
  invoke<void>("review_set_hunk", { changeId, path, key, reviewed, shownKeys });
export const reviewSetFile = (changeId: string, path: string, reviewed: boolean, shownKeys: string[]) =>
  invoke<void>("review_set_file", { changeId, path, reviewed, shownKeys });
export const reviewSetGroup = (changeId: string, reviewed: boolean, files: { path: string; shownKeys: string[] }[]) =>
  invoke<void>("review_set_group", { changeId, reviewed, files });
export const history = () => invoke<Entry[]>("history");
export const runJj = (args: string[], hunk?: HunkRef) => invoke<Run>("run_jj", { args, hunk });

export const onRepoChanged = (handler: () => void) => getCurrentWebviewWindow().listen("repo-changed", handler);
export const onWorkingCopyChanged = (handler: () => void) =>
  getCurrentWebviewWindow().listen("working-copy-changed", handler);
export const onReviewChanged = (handler: (changeIds: string[]) => void) =>
  getCurrentWebviewWindow().listen<string[]>("review-changed", (event) => handler(event.payload));

const SETTINGS_FILE = "settings.json";
const SETTINGS_KEY = "settings";

export async function loadSettings(): Promise<Partial<Settings> | undefined> {
  const store = await load(SETTINGS_FILE);
  return store.get<Partial<Settings>>(SETTINGS_KEY);
}

export async function saveSettings(settings: Settings): Promise<void> {
  const store = await load(SETTINGS_FILE);
  await store.set(SETTINGS_KEY, settings);
}

export async function onSettingsChanged(handler: (saved: Partial<Settings> | undefined) => void) {
  const store = await load(SETTINGS_FILE);
  await store.onKeyChange<Partial<Settings>>(SETTINGS_KEY, handler);
}
