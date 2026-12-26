import { memo, useMemo } from "react";
import { Diff, Hunk, type HunkTokens } from "react-diff-view";

import { toHunk } from "@/core/diffLines";
import type { Block } from "@/types";

export const DiffLines = memo(function DiffLines({ block, tokens }: { block: Block; tokens: HunkTokens | null }) {
  const hunks = useMemo(() => [toHunk(block)], [block]);
  return (
    <Diff viewType="unified" diffType="modify" hunks={hunks} tokens={tokens}>
      {([hunk]) => <Hunk hunk={hunk} />}
    </Diff>
  );
});
