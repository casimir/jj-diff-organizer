import { markEdits, tokenize, type HunkTokens } from "react-diff-view";
import refractor from "refractor";

import { toMarkEditsHunk, toFileHunk } from "@/core/diffLines";
import { errorMessage } from "@/error";
import { BlockKind, type Block } from "@/types";

export interface TokenizeRequest {
  language: string;
  blocks: Block[];
}

export type TokenizeResponse = { tokens: HunkTokens | null } | { error: string };

function respond({ language, blocks }: TokenizeRequest): TokenizeResponse {
  if (!refractor.registered(language)) return { tokens: null };

  try {
    const changed = blocks.flatMap((b) => (b.kind === BlockKind.Hunk ? [toMarkEditsHunk(b)] : []));
    const tokens = tokenize([toFileHunk(blocks)], {
      highlight: true,
      refractor,
      language,
      enhancers: [markEdits(changed, { type: "block" })],
    });
    return { tokens };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}

self.onmessage = ({ data }: MessageEvent<TokenizeRequest>) => self.postMessage(respond(data));
