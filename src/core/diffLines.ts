import type { ChangeData, HunkData } from "react-diff-view";

import { BlockKind, type Block, type HunkBlock } from "@/types";

const CONTEXT = 3;
const SHORTEST_FOLD = 3;

export const FOLD = "fold";

/** A run of unchanged lines that is not shown. */
export interface Fold {
  kind: typeof FOLD;
  count: number;
}

const contextChanges = (lines: string[], old: number, next: number): ChangeData[] =>
  lines.map((content, i) => ({
    type: "normal",
    isNormal: true,
    content,
    oldLineNumber: old + i,
    newLineNumber: next + i,
  }));

const removedChanges = ({ removed, old }: HunkBlock): ChangeData[] =>
  removed.map((content, i) => ({ type: "delete", isDelete: true, content, lineNumber: old + i }));

const addedChanges = ({ added, new: next }: HunkBlock): ChangeData[] =>
  added.map((content, i) => ({ type: "insert", isInsert: true, content, lineNumber: next + i }));

const changesOf = (block: Block): ChangeData[] =>
  block.kind === BlockKind.Context
    ? contextChanges(block.lines, block.old, block.new)
    : [...removedChanges(block), ...addedChanges(block)];

function hunkData(changes: ChangeData[], oldStart: number, newStart: number): HunkData {
  return {
    content: "",
    oldStart,
    newStart,
    oldLines: changes.filter((c) => c.type !== "insert").length,
    newLines: changes.filter((c) => c.type !== "delete").length,
    changes,
  };
}

export const toHunk = (block: Block): HunkData => hunkData(changesOf(block), block.old, block.new);

export const toFileHunk = (blocks: Block[]): HunkData => hunkData(blocks.flatMap(changesOf), 1, 1);

const fromFirstText = (changes: ChangeData[]) => {
  const first = changes.findIndex((c) => c.content !== "");
  return first === -1 ? [] : changes.slice(first);
};

export function toMarkEditsHunk(block: HunkBlock): HunkData {
  // Bug in react-diff-view 3.3.3: markEdits loses the leading empty lines of a side, which shifts every mark.
  const changes = [...fromFirstText(removedChanges(block)), ...fromFirstText(addedChanges(block))];
  return hunkData(changes, block.old, block.new);
}

export function foldBlocks(blocks: Block[]): (Block | Fold)[] {
  return blocks.flatMap((block, i): (Block | Fold)[] => {
    if (block.kind !== BlockKind.Context) return [block];

    const head = blocks[i - 1]?.kind === BlockKind.Hunk ? CONTEXT : 0;
    const tail = blocks[i + 1]?.kind === BlockKind.Hunk ? CONTEXT : 0;
    const count = block.lines.length - head - tail;
    if (count < SHORTEST_FOLD) return [block];

    const after = block.lines.length - tail;
    return [
      ...(head ? [{ ...block, lines: block.lines.slice(0, head) }] : []),
      { kind: FOLD, count },
      ...(tail ? [{ ...block, old: block.old + after, new: block.new + after, lines: block.lines.slice(after) }] : []),
    ];
  });
}
