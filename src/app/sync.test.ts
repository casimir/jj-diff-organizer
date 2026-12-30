import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "@/api";
import { runCommand } from "@/system/process";

import { requestRefresh } from "./sync";

vi.mock("@/api");
vi.mock("@/system/process");

/** Whether each graph read recorded the working copy. */
const snapshots = () =>
  vi
    .mocked(runCommand)
    .mock.calls.filter(([{ args }]) => !args.includes("op"))
    .map(([{ args }]) => !args.includes("--ignore-working-copy"));

/** Starts a read refresh whose graph read stays in flight until `finish` is called. */
const startRead = () => {
  let finish = () => {};
  vi.mocked(runCommand).mockReturnValueOnce(new Promise((resolve) => (finish = () => resolve(""))));
  const done = requestRefresh("read");
  return { finish, done };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(runCommand).mockResolvedValue("");
  vi.mocked(api.watchFailure).mockResolvedValue(null);
});

describe("requests made during a refresh", () => {
  it("collapse into one follow-up that snapshots if any asked to", async () => {
    const { finish, done } = startRead();
    void requestRefresh("snapshot");
    void requestRefresh("read");
    finish();
    await done;

    expect(snapshots()).toEqual([false, true]);
  });
});
