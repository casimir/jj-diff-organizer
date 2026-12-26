import { markEdits, tokenize, type HunkTokens } from "react-diff-view";
import { describe, expect, it } from "vitest";

import { BlockKind, type ContextBlock, type HunkBlock } from "@/types";

import { FOLD, foldBlocks, toMarkEditsHunk, toFileHunk } from "./diffLines";

const context = (count: number, start = 1): ContextBlock => ({
  kind: BlockKind.Context,
  old: start,
  new: start,
  lines: Array.from({ length: count }, (_, i) => `line ${start + i}`),
});

const hunk = (removed: string[], added: string[], at = 1): HunkBlock => ({
  kind: BlockKind.Hunk,
  key: "k",
  old: at,
  new: at,
  removed,
  added,
});

const shape = (rows: ReturnType<typeof foldBlocks>) =>
  rows.map((row) => {
    if (row.kind === FOLD) return `fold ${row.count}`;

    return row.kind === BlockKind.Context ? `${row.new}+${row.lines.length}` : "hunk";
  });

describe("folding", () => {
  it("keeps 3 lines next to each hunk and numbers what follows a fold", () => {
    const rows = foldBlocks([context(10), hunk(["a"], ["b"]), context(12, 12), hunk(["c"], ["d"]), context(8, 25)]);

    expect(shape(rows)).toEqual(["fold 7", "8+3", "hunk", "12+3", "fold 6", "21+3", "hunk", "25+3", "fold 5"]);
  });

  it("folds only when 3 lines or more would be hidden", () => {
    expect(shape(foldBlocks([hunk([], ["a"]), context(8), hunk([], ["b"])]))).toEqual(["hunk", "1+8", "hunk"]);
    expect(shape(foldBlocks([hunk([], ["a"]), context(9), hunk([], ["b"])]))).toEqual([
      "hunk",
      "1+3",
      "fold 3",
      "7+3",
      "hunk",
    ]);
  });
});

const editedLines = (side: HunkTokens["new"]) =>
  side.flatMap((tokens, i) => (tokens.some((t) => t.type === "edit") ? [i + 1] : []));

describe("marking changed words", () => {
  it("marks the right lines of a hunk that starts with empty ones", () => {
    const block = hunk(["", "keep", "old value"], ["", "keep", "new value"]);

    const tokens = tokenize([toFileHunk([block])], { enhancers: [markEdits([toMarkEditsHunk(block)], { type: "block" })] });

    expect(editedLines(tokens.old)).toEqual([3]);
    expect(editedLines(tokens.new)).toEqual([3]);
  });
});
