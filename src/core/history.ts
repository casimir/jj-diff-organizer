import { GUI_MARKER, parseJsonLine, READ_FLAGS } from "@/core/jj";
import type { Entry, Run, WatchFailure } from "@/types";

const OP_LOG_LIMIT = 200;

const OP_TEMPLATE = String.raw`if(!self.snapshot(), "{\"op\":" ++ json(self) ++ ",\"start_ms\":\"" ++ self.time().start().format("%s%3f") ++ "\"}\n")`;

interface OpLine {
  op: {
    id: string;
    description: string;
    attributes: { args?: string };
  };
  start_ms: string;
}

export const historyCommand = () => ({
  program: "jj",
  args: [...READ_FLAGS, "op", "log", "--no-graph", "--limit", String(OP_LOG_LIMIT), "--template", OP_TEMPLATE],
  parse: (output: string): Entry[] =>
    output
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const { op, start_ms } = parseJsonLine<OpLine>(line);
        const args = op.attributes.args ?? "";
        return {
          id: op.id,
          time: Number(start_ms),
          command: args.replaceAll(` --config '${GUI_MARKER}'`, "") || op.description,
          gui: args.includes(GUI_MARKER),
          failed: false,
          detail: op.description,
        };
      }),
});

export const failureOf = (run: Run): Entry => ({
  id: `failure-${run.id}`,
  time: run.started,
  command: run.command,
  gui: true,
  failed: true,
  detail: [run.stdout, run.stderr].filter(Boolean).join("\n"),
});

export const watchFailureOf = ({ time, message }: WatchFailure): Entry => ({
  id: "watch-failure",
  time,
  command: "watch working copy",
  gui: true,
  failed: true,
  detail: message,
});

export const mergeHistory = (entries: Entry[], others: Entry[]): Entry[] =>
  [...entries, ...others].sort((a, b) => a.time - b.time);
