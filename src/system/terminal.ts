import { Channel, invoke } from "@tauri-apps/api/core";

export function ptyStart(
  cols: number,
  rows: number,
  onData: (bytes: Uint8Array) => void,
  onExit: () => void,
) {
  const channel = new Channel<ArrayBuffer | "exit">();
  channel.onmessage = (message) =>
    message === "exit" ? onExit() : onData(new Uint8Array(message));
  return invoke<void>("pty_start", { cols, rows, channel });
}
export const ptyWrite = (data: string) => invoke<void>("pty_write", { data });
export const ptyResize = (cols: number, rows: number) => invoke<void>("pty_resize", { cols, rows });
