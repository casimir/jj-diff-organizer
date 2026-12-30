import { create } from "zustand";

import * as api from "@/api";
import { useDiffStore } from "@/app/diff";
import { useGraphStore } from "@/app/graph";
import { useHistoryStore } from "@/app/history";
import { useSelectionStore } from "@/app/selection";
import { onWindowFocused } from "@/system/window";
import type { RepoInfo } from "@/types";

type Refresh = "read" | "snapshot";

export const useSyncStore = create(() => ({ refreshing: false }));

let pending: Refresh | null = null;

/**
 * Refreshes the view, recording the working copy first for a `snapshot` request.
 *
 * @remarks
 * One refresh runs at a time. Requests made meanwhile collapse into a single follow-up, which
 * snapshots if any of them asked for it.
 */
export async function requestRefresh(kind: Refresh): Promise<void> {
  if (pending !== "snapshot") pending = kind;
  if (useSyncStore.getState().refreshing) return;

  useSyncStore.setState({ refreshing: true });
  try {
    while (pending) {
      const snapshot = pending === "snapshot";
      pending = null;
      await useGraphStore.getState().refresh(snapshot);
      await Promise.all([useDiffStore.getState().refresh(), useHistoryStore.getState().refresh()]);
    }
  } finally {
    useSyncStore.setState({ refreshing: false });
  }
}

/** Listeners live as long as the window: a window shows one repository. */
export async function startSync(info: RepoInfo): Promise<void> {
  useGraphStore.getState().init(info);
  await requestRefresh("snapshot");
  useSelectionStore.getState().selectWorkingCopy();
  await Promise.all([
    api.onRepoChanged(() => void requestRefresh("read")),
    api.onWorkingCopyChanged(() => void requestRefresh("snapshot")),
    onWindowFocused(() => void requestRefresh("snapshot")),
    api.onReviewChanged((ids) => void useDiffStore.getState().reloadMarks(ids)),
  ]);
}
