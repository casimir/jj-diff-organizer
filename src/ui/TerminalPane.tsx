import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";

import { useTerminalStore } from "@/app/terminal";
import { terminalHandler } from "@/core/dnd/targets/terminal";
import { errorMessage } from "@/error";
import { readClipboard, writeClipboard } from "@/system/clipboard";
import { IS_MAC } from "@/system/platform";
import { ptyResize, ptyStart, ptyWrite } from "@/system/terminal";
import { ErrorText } from "@/ui/components/ErrorText";
import { Hint } from "@/ui/components/Hint";
import { colorScheme, useColorScheme } from "@/ui/hooks/useColorScheme";
import { useSoloDropTarget } from "@/ui/hooks/useDropTarget";
import { MOD } from "@/ui/keys";
import { TERMINAL_THEMES } from "@/ui/terminalThemes";

const TERMINAL_ID = "terminal";
const EXIT_NOTICE = new TextEncoder().encode("\r\n[shell exited, press Enter to restart]");

export function TerminalPane() {
  const host = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const dropTarget = useSoloDropTarget(TERMINAL_ID, pane, { handler: terminalHandler });
  const termRef = useRef<Terminal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const maximized = useTerminalStore((s) => s.maximized);
  const theme = TERMINAL_THEMES[useColorScheme()];

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = theme;
  }, [theme]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let cancelled = false;
    let exited = false;
    const fail = (e: unknown) => {
      if (!cancelled) setError(errorMessage(e));
    };
    setError(null);

    const term = new Terminal({
      fontFamily: "monospace",
      fontSize: 13,
      scrollback: 10_000,
      cursorBlink: true,
      theme: TERMINAL_THEMES[colorScheme()],
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    fit.fit();
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(element);
    termRef.current = term;

    if (!IS_MAC) {
      term.attachCustomKeyEventHandler((e) => {
        if (e.type !== "keydown" || !e.ctrlKey || !e.shiftKey) return true;

        if (e.code === "KeyC") {
          e.preventDefault();
          writeClipboard(term.getSelection()).catch(fail);
          return false;
        }

        if (e.code === "KeyV") {
          e.preventDefault();
          readClipboard()
            .then((text) => term.paste(text))
            .catch(fail);
          return false;
        }

        return true;
      });
    }

    term.onData((data) => {
      if (!exited) ptyWrite(data).catch(fail);
      else if (data === "\r") setSession((n) => n + 1);
    });
    term.onResize(({ cols, rows }) => {
      if (!exited) ptyResize(cols, rows).catch(fail);
    });

    ptyStart(
      term.cols,
      term.rows,
      (bytes) => term.write(bytes),
      () => {
        exited = true;
        term.write(EXIT_NOTICE);
      },
    )
      .then(() => {
        if (cancelled) return;
        term.focus();
        useTerminalStore.getState().setFocusTerminal(() => term.focus());
        useTerminalStore.getState().setInsertIntoTerminal((text) => {
          if (!exited) ptyWrite(text).catch(fail);
          term.focus();
        });
      })
      .catch(fail);

    return () => {
      cancelled = true;
      useTerminalStore.getState().setFocusTerminal(() => { });
      useTerminalStore.getState().setInsertIntoTerminal(() => { });
      observer.disconnect();
      termRef.current = null;
      term.dispose();
    };
  }, [session]);

  return (
    <div
      ref={pane}
      data-terminal
      {...dropTarget}
      style={{ background: theme.background }}
      className={`flex flex-col gap-1 p-1 ${maximized ? "fixed inset-0 z-(--z-overlay)" : "relative h-full"}`}
    >
      {error && (
        <ErrorText className="absolute inset-x-0 top-0 z-(--z-sticky)">{error}</ErrorText>
      )}
      <div key={session} ref={host} className="min-h-0 w-full flex-1" />
      <div className="flex shrink-0 gap-3 text-muted">
        <Hint keys={[`${MOD}+2`]}>focus</Hint>
        <Hint keys={[`${MOD}+Shift+M`]}>{maximized ? "restore" : "maximize"}</Hint>
      </div>
    </div>
  );
}
