import type { HunkTokens } from "react-diff-view";

import type { Block } from "@/types";
import type { TokenizeRequest, TokenizeResponse } from "@/ui/highlight/worker";

type TokensCallback = (tokens: HunkTokens | null) => void;

export interface Highlighter {
  requestTokens: (language: string, blocks: Block[], onTokens: TokensCallback) => void;
  dropPending: () => void;
}

interface Job {
  request: TokenizeRequest;
  onTokens: TokensCallback;
  onError: (message: string) => void;
  dropped: AbortSignal;
}

let worker: Worker | null = null;
let running: Job | null = null;
const queue: Job[] = [];

function runNext(): void {
  if (running) return; // a job is being processed already

  while (true) {
    running = queue.shift() ?? null;
    if (!running) return; // nothing left to do
    if (!running.dropped.aborted) break; // found a job still wanted
  }

  worker ??= startWorker();
  worker.postMessage(running.request);
}

function startWorker(): Worker {
  const started = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  started.onmessage = ({ data }: MessageEvent<TokenizeResponse>) => {
    const done = running;
    running = null;
    runNext();
    if (!done || done.dropped.aborted) return;

    if ("error" in data) {
      done.onError(data.error);
    } else {
      done.onTokens(data.tokens);
    }
  };
  started.onerror = (e) => {
    const failed = running;
    started.terminate();
    worker = null;
    running = null;
    queue.length = 0;
    failed?.onError(e.message);
  };
  return started;
}

export function createHighlighter(onError: (message: string) => void): Highlighter {
  let drop = new AbortController();

  return {
    requestTokens: (language, blocks, onTokens) => {
      queue.push({ request: { language, blocks }, onTokens, onError, dropped: drop.signal });
      runNext();
    },
    dropPending: () => {
      drop.abort();
      drop = new AbortController();
    },
  };
}
