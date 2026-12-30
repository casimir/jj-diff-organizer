import { create } from "zustand";

import * as api from "@/api";
import { failureOf, historyCommand, mergeHistory, watchFailureOf } from "@/core/history";
import { errorMessage } from "@/error";
import { runCommand } from "@/system/process";
import type { Entry, Run } from "@/types";

interface HistoryState {
  entries: Entry[];
  failures: Entry[];
  error: string | null;
  selectedKey: string | null;
  select: (key: string | null) => void;
  showFailure: (run: Run) => void;
  refresh: () => Promise<void>;
}

let latestRefresh = 0;

export const useHistoryStore = create<HistoryState>((set, get) => ({
  entries: [],
  failures: [],
  error: null,
  selectedKey: null,
  select: (selectedKey) => set({ selectedKey }),
  showFailure: (run) => {
    const failure = failureOf(run);
    set((s) => ({
      failures: [...s.failures, failure],
      entries: mergeHistory(s.entries, [failure]),
      selectedKey: failure.id,
    }));
  },
  refresh: async () => {
    const seq = ++latestRefresh;
    try {
      const command = historyCommand();
      const [output, watch] = await Promise.all([runCommand(command), api.watchFailure()]);
      if (seq !== latestRefresh) return;

      const failures = watch ? [...get().failures, watchFailureOf(watch)] : get().failures;
      set({ entries: mergeHistory(command.parse(output), failures), error: null });
    } catch (e) {
      if (seq === latestRefresh) set({ error: errorMessage(e) });
    }
  },
}));
