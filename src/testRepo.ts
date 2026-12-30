/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { onTestFinished } from "vitest";

export function jj(dir: string, args: string[]): string {
  return execFileSync("jj", args, {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, JJ_USER: "test", JJ_EMAIL: "test@example.com" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "jjdo-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function initRepo(): string {
  const dir = tempDir();
  jj(dir, ["git", "init", "."]);
  return dir;
}
