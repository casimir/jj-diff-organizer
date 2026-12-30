/// <reference types="node" />
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { graphCommand } from "@/core/graph";
import { failureOf, historyCommand, mergeHistory } from "@/core/history";
import { initRepo, jj } from "@/testRepo";
import type { Run } from "@/types";

const opLine = (id: string, time: number, args = "") =>
  JSON.stringify({ op: { id, description: id, attributes: { args } }, start_ms: String(time) });

const run: Run = { id: 1, command: "jj new", stdout: "", stderr: "nope", exit_code: 1, started: 15, op_after: [] };

const { args, parse } = historyCommand();

describe("reading the history", () => {
  it("reads every operation of a repo, including the root at epoch zero", () => {
    const entries = parse(jj(initRepo(), args));

    expect(entries.at(-1)?.time).toBe(0);
    expect(entries[0].time).toBeGreaterThan(0);
  });

  it("leaves out the snapshot operations", () => {
    const dir = initRepo();
    const listed = () => parse(jj(dir, args)).length;
    const before = listed();

    writeFileSync(path.join(dir, "a.txt"), "a\n");
    jj(dir, graphCommand("@", true).args);

    expect(jj(dir, ["op", "log"])).toContain("snapshot working copy");
    expect(listed()).toBe(before);
  });

  it("flags the app's commands and hides the marker from them", () => {
    const [entry] = parse(
      opLine("a", 1, "jj '--color=never' --no-pager --config 'jjdo.gui=true' --quiet new"),
    );

    expect(entry).toMatchObject({ gui: true, command: "jj '--color=never' --no-pager --quiet new" });
  });
});

describe("mergeHistory", () => {
  it("orders operations and failures by time", () => {
    const ops = [opLine("b", 20), opLine("a", 10)].join("\n");

    const ids = mergeHistory(parse(ops), [failureOf(run)]).map((e) => e.id);

    expect(ids).toEqual(["a", "failure-1", "b"]);
  });
});
