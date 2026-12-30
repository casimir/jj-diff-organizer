/// <reference types="node" />
import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { graphCommand, successorsCommand } from "@/core/graph";
import { initRepo, jj, tempDir } from "@/testRepo";

const graph = (dir: string, revset: string, snapshot = false) => {
  const command = graphCommand(revset, snapshot);
  return command.parse(jj(dir, command.args));
};

const successors = (dir: string, changeId: string) => {
  const command = successorsCommand(changeId);
  return command.parse(jj(dir, command.args));
};

const changeId = (dir: string, rev: string) => jj(dir, ["log", "--no-graph", "-r", rev, "-T", "change_id"]);

const opHeads = (dir: string) => readdirSync(path.join(dir, ".jj", "repo", "op_heads", "heads"));

/** A repo with two concurrent operations, which the next regular command would merge. */
function divergentRepo() {
  const dir = initRepo();
  const before = jj(dir, ["op", "log", "--no-graph", "-n1", "-T", "id.short()"]);
  jj(dir, ["describe", "-m", "one"]);
  jj(dir, ["--at-op", before, "describe", "-m", "two"]);
  return dir;
}

describe("reading the graph", () => {
  it("marks a tag unsynced once it moves away from its pushed target", () => {
    const dir = initRepo();
    const remote = tempDir();
    jj(remote, ["git", "init", "."]);
    jj(dir, ["git", "remote", "add", "origin", remote]);
    jj(dir, ["describe", "-m", "first"]);
    jj(dir, ["tag", "set", "v1", "-r", "@"]);
    jj(dir, ["git", "push", "--remote", "origin", "--tag", "v1"]);
    const tagged = () => graph(dir, "tags()")[0];

    expect(tagged()).toMatchObject({ tags: ["v1"], unsynced_tags: [] });

    jj(dir, ["new", "-m", "second"]);
    jj(dir, ["tag", "set", "v1", "-r", "@", "--allow-move"]);
    expect(tagged().unsynced_tags).toEqual(["v1"]);
  });

  it("shows the currently configured default for an empty revset", () => {
    const dir = initRepo();
    jj(dir, ["describe", "-m", "first"]);
    jj(dir, ["new", "-m", "second"]);
    const shown = () => graph(dir, "").map((c) => c.desc);

    jj(dir, ["config", "set", "--repo", "revsets.log", "@"]);
    expect(shown()).toEqual(["second"]);

    jj(dir, ["config", "set", "--repo", "revsets.log", "@-"]);
    expect(shown()).toEqual(["first"]);
  });

  it("gives divergent commits the IDs that resolve to each of them", () => {
    const dir = divergentRepo();
    jj(dir, ["log", "--no-graph", "-T", ""]);

    const divergent = graph(dir, "all()").filter((c) => c.divergent);

    expect(divergent).toHaveLength(2);
    expect(divergent[0].change_id).not.toBe(divergent[1].change_id);
    for (const change of divergent) {
      expect(change.change_id).toContain("/");
      expect(jj(dir, ["log", "--no-graph", "-r", change.change_id, "-T", "commit_id"])).toBe(change.commit_id);
    }
  });

  it("records the working copy only for a snapshot", () => {
    const dir = initRepo();
    writeFileSync(path.join(dir, "a.txt"), "a\n");

    expect(graph(dir, "@")[0].empty).toBe(true);
    expect(graph(dir, "@", true)[0].empty).toBe(false);
  });

  it("does not merge divergent operations on a snapshot", () => {
    const dir = divergentRepo();
    const heads = opHeads(dir);

    expect(() => graph(dir, "all()", true)).toThrow();
    expect(opHeads(dir)).toEqual(heads);
  });
});

describe("successors", () => {
  it("follow a squash but not an abandon", () => {
    const dir = initRepo();
    jj(dir, ["new", "-m", "target"]);
    jj(dir, ["bookmark", "create", "target"]);
    jj(dir, ["new", "root()", "-m", "source"]);
    jj(dir, ["bookmark", "create", "source"]);
    writeFileSync(path.join(dir, "a.txt"), "a\n");
    writeFileSync(path.join(dir, "b.txt"), "b\n");
    jj(dir, ["status"]);
    const source = changeId(dir, "source");
    const target = changeId(dir, "target");

    expect(successors(dir, source)).toEqual([]);

    jj(dir, ["squash", "--from", "source", "--into", "target", "--use-destination-message", "a.txt"]);
    expect(successors(dir, source)).toEqual([target]);

    jj(dir, ["abandon", "source"]);
    expect(successors(dir, target)).toEqual([]);
  });

  it("reject an ID that would break out of the template", () => {
    expect(() => successorsCommand('x") ++ "')).toThrow("invalid change id");
  });
});
