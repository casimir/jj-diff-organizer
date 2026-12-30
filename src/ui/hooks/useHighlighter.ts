import { useEffect, useState } from "react";

import { createHighlighter } from "@/ui/highlight/highlighter";

export function useHighlighter(onError: (message: string) => void) {
  const [highlighter] = useState(() => createHighlighter(onError));
  useEffect(() => highlighter.dropPending, [highlighter]);

  return highlighter;
}
