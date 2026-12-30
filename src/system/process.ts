import { invoke } from "@tauri-apps/api/core";

/**
 * Runs a program at the root of the window's repository and returns its standard output.
 *
 * @throws The program's error output when it fails, or why it could not be run.
 */
export const runCommand = ({ program, args }: { program: string; args: string[] }) =>
  invoke<string>("run_command", { program, args });
