import { useEffect, useMemo, useRef, type ComponentProps, type ReactNode } from "react";
import type { HunkTokens } from "react-diff-view";
import { ChevronDown, ChevronRight } from "lucide-react";

import { useDiffStore } from "@/app/diff";
import { useSelectedChange, useSelectionStore } from "@/app/selection";
import { FOLD, foldBlocks } from "@/core/diffLines";
import type { DragObject } from "@/core/dnd/objects";
import { diffStat, fileState, hunkState, isCollapsed } from "@/core/hunks";
import { languageFor } from "@/core/language";
import { sameLeaf, showsHunks } from "@/core/selection";
import { BlockKind, FileStatus, type FileView, type HunkBlock } from "@/types";
import { CopyButton } from "@/ui/components/CopyButton";
import { Header } from "@/ui/components/Header";
import type { Highlighter } from "@/ui/highlight/highlighter";
import { useDragObject } from "@/ui/hooks/useDragObject";
import { useHighlighter } from "@/ui/hooks/useHighlighter";
import { useTokens } from "@/ui/hooks/useTokens";
import { DiffLines } from "@/ui/widgets/DiffLines";
import { DiffStat } from "@/ui/widgets/DiffStat";
import { ReviewDot } from "@/ui/widgets/ReviewDot";

function Gutter({ rail, children, className = "", ...props }: ComponentProps<"div"> & { rail?: ReactNode }) {
  return (
    <div className={`flex ${className}`} {...props}>
      <div className="flex w-8 shrink-0 items-center justify-center">{rail}</div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <div className="px-2 py-1 text-dim">{children}</div>;
}

function Hunk({ file, block, tokens, reviewable }: {
  file: FileView;
  block: HunkBlock;
  tokens: HunkTokens | null;
  reviewable: boolean;
}) {
  const hunkKey = block.key;
  const empty = block.removed.length === 0 && block.added.length === 0;
  const state = useDiffStore((s) => hunkState(file, s.marks, hunkKey));
  const pos = { path: file.path, key: hunkKey };
  const selected = useSelectionStore((s) => sameLeaf(s.selection?.file, { path: file.path, hunk: hunkKey }));
  const ref = useRef<HTMLDivElement>(null);
  const change = useSelectedChange();
  const movable =
    !!change && !change.immutable && !empty && (file.status === FileStatus.Modified || file.status === FileStatus.Added);
  const object: DragObject | undefined = change && {
    kind: "hunk",
    from: change,
    ...pos,
  };
  const dragAttributes = useDragObject(`hunk:${file.path}:${hunkKey}`, ref, object, !movable);

  return (
    <Gutter
      ref={ref}
      onClick={() => useSelectionStore.getState().selectHunk(file.path, hunkKey)}
      {...dragAttributes}
      data-leaf=""
      data-path={file.path}
      data-hunk={hunkKey}
      data-selected={selected || undefined}
      className="scroll-mt-[calc(var(--header-h)+1lh)] scroll-mb-[1lh]"
      rail={
        reviewable && (
          <ReviewDot
            state={state}
            onClick={() => {
              useSelectionStore.getState().selectHunk(file.path, hunkKey);
              void useSelectionStore.getState().toggleHunk();
            }}
          />
        )
      }
    >
      {empty ? (
        <Notice>{file.binary ? "Binary file" : "No content changes"}</Notice>
      ) : (
        <DiffLines block={block} tokens={tokens} />
      )}
    </Gutter>
  );
}

function FileTitle({ file }: { file: FileView }) {
  return (
    <>
      <FilePath file={file} />
      {file.old_mode && file.mode && (
        <span className="text-muted">
          {" "}
          {file.old_mode} → {file.mode}
        </span>
      )}
    </>
  );
}

function FilePath({ file }: { file: FileView }) {
  if (!file.old_path) return file.path;
  if (file.status === FileStatus.Renamed) {
    return (
      <>
        <span className="text-muted">{file.old_path} → </span>
        {file.path}
      </>
    );
  }
  return (
    <>
      {file.path} <span className="text-muted">(copied from {file.old_path})</span>
    </>
  );
}

function FileDiff({ file, highlighter, reviewable }: {
  file: FileView;
  highlighter: Highlighter;
  reviewable: boolean;
}) {
  const stat = useMemo(() => diffStat([file]), [file]);
  const rows = useMemo(() => foldBlocks(file.blocks), [file]);
  const collapsed = useDiffStore((s) => isCollapsed(file, s.marks, s.collapse, reviewable));
  const tokens = useTokens(highlighter, languageFor(file.path), file.diff_digest, file.blocks, !collapsed);
  const state = useDiffStore((s) => fileState(file, s.marks));
  const selected = useSelectionStore((s) => sameLeaf(s.selection?.file, { path: file.path }));
  const isLeaf = !showsHunks(file, collapsed);
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <section data-path={file.path}>
      <Header
        data-leaf={isLeaf ? "" : undefined}
        data-path={file.path}
        data-selected={selected || undefined}
        onClick={() => {
          useSelectionStore.getState().selectFile(file.path);
          useSelectionStore.getState().toggleCollapse(file.path);
        }}
        className="sticky top-0 z-(--z-sticky) cursor-pointer bg-subtle"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Chevron className="size-3.5 shrink-0 text-muted" />
          {reviewable && state && (
            <ReviewDot
              state={state}
              onClick={() => {
                useSelectionStore.getState().selectFile(file.path);
                void useSelectionStore.getState().toggleFile(file.path);
              }}
            />
          )}
          <FileTitle file={file} />
          {file.generated && <span className="text-muted">generated</span>}
          <CopyButton text={file.path} label="Copy path" onError={useDiffStore.getState().reportDetailsError} />
        </div>
        {!file.binary && <DiffStat {...stat} />}
      </Header>
      {!collapsed && (
        <>
          {rows.map((row, i) => {
            if (row.kind === BlockKind.Hunk) {
              return <Hunk key={i} file={file} block={row} tokens={tokens} reviewable={reviewable} />;
            }

            return (
              <Gutter key={i}>
                {row.kind === FOLD ? (
                  <div className="px-2 text-muted italic">{row.count} unmodified lines</div>
                ) : (
                  <DiffLines block={row} tokens={tokens} />
                )}
              </Gutter>
            );
          })}
        </>
      )}
    </section>
  );
}

export function DiffView({ files, reviewable }: { files: FileView[]; reviewable: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const reveal = useSelectionStore((s) => s.reveal);
  const marks = useDiffStore((s) => s.marks);
  const collapse = useDiffStore((s) => s.collapse);
  const highlighter = useHighlighter(useDiffStore.getState().reportDetailsError);

  useEffect(() => {
    const selected = container.current?.querySelector("[data-selected]");
    if (reveal?.target === "file") {
      selected?.closest("section")?.scrollIntoView({ block: "start" });
    } else if (reveal) {
      selected?.scrollIntoView({ block: "nearest" });
    }
  }, [reveal]);

  useEffect(() => {
    const root = container.current;
    if (!root) return;

    const visible = new Set<Element>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visible.add(entry.target);
          } else {
            visible.delete(entry.target);
          }
        }
        const leaves = Array.from(root.querySelectorAll<HTMLElement>("[data-leaf]")).flatMap((el) =>
          visible.has(el) && el.dataset.path ? [{ path: el.dataset.path, hunk: el.dataset.hunk }] : [],
        );
        useSelectionStore.getState().scrolled(leaves);
      },
      { root },
    );
    root.querySelectorAll("[data-leaf]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [files, marks, collapse]);

  return (
    <div ref={container} className="h-full overflow-auto font-mono">
      {files.map((file) => (
        <FileDiff key={file.path} file={file} highlighter={highlighter} reviewable={reviewable} />
      ))}
    </div>
  );
}
