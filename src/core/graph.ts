import { parseJsonLine, READ_FLAGS, SNAPSHOT_FLAGS } from "@/core/jj";
import type { Change } from "@/types";

const CHANGE_TEMPLATE = String.raw`json({
  "change_id" => stringify(change_id ++ if(divergent, "/" ++ change_offset)),
  "short" => stringify(change_id.short(8) ++ if(divergent, "/" ++ change_offset)),
  "short_prefix" => change_id.shortest(8).prefix(),
  "commit_id" => commit_id,
  "parents" => parents.map(|p| p.commit_id()),
  "desc" => description.first_line(),
  "committed_ms" => committer.timestamp().format("%s%3f"),
  "bookmarks" => local_bookmarks.map(|b| b.name()),
  "unsynced_bookmarks" => local_bookmarks.filter(|b| !b.synced()).map(|b| b.name()),
  "tags" => local_tags.map(|t| t.name()),
  "unsynced_tags" => local_tags.filter(|t| !t.synced()).map(|t| t.name()),
  "wc" => current_working_copy,
  "immutable" => immutable,
  "divergent" => divergent,
  "empty" => empty,
  "conflict" => conflict,
}) ++ "\n"`;

/**
 * Returns the command listing the changes of `revset`, or of jj's default when it is empty, in the
 * same order as the CLI. `snapshot` records the working copy first.
 */
export const graphCommand = (revset: string | null, snapshot: boolean) => ({
  program: "jj",
  args: [
    ...(snapshot ? SNAPSHOT_FLAGS : READ_FLAGS),
    "log",
    "--template",
    CHANGE_TEMPLATE,
    ...(revset ? ["--revision", revset] : []),
  ],
  parse: (output: string): Change[] =>
    output.split("\n").flatMap((line) => {
      const start = line.indexOf("{");
      if (start === -1) return [];

      const change = parseJsonLine<Omit<Change, "committed_ms"> & { committed_ms: string }>(line.slice(start));
      return [{ ...change, committed_ms: Number(change.committed_ms) }];
    }),
});

/**
 * Returns the command listing the successors of a change, as change IDs. A successor of `changeId`
 * is any change that has it as a jj predecessor.
 */
export function successorsCommand(changeId: string) {
  // The ID is interpolated into the template.
  if (!/^[A-Za-z0-9]*$/.test(changeId)) {
    throw new Error(`invalid change id: ${changeId}`);
  }
  const template = `if(stringify(commit.change_id()) != "${changeId}" && predecessors.any(|p| stringify(p.change_id()) == "${changeId}"), commit.change_id() ++ "\\n")`;
  return {
    program: "jj",
    args: [...READ_FLAGS, "evolog", "--revisions", "all()", "--no-graph", "--template", template],
    parse: (output: string) => [...new Set(output.split("\n").filter(Boolean))].sort(),
  };
}
