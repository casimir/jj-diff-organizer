import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "@/api";

import { requestRefresh } from "./sync";

vi.mock("@/api");

const snapshots = () => vi.mocked(api.graph).mock.calls.map(([, snapshot]) => snapshot);

/** Starts a read refresh whose graph read stays in flight until `finish` is called. */
const startRead = () => {
  let finish = () => {};
  vi.mocked(api.graph).mockReturnValueOnce(new Promise((resolve) => (finish = () => resolve([]))));
  const done = requestRefresh("read");
  return { finish, done };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.graph).mockResolvedValue([]);
  vi.mocked(api.history).mockResolvedValue([]);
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
