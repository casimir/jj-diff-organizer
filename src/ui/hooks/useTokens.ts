import { TTLCache } from "@isaacs/ttlcache";
import { startTransition, useEffect, useRef, useState } from "react";
import type { HunkTokens } from "react-diff-view";

import type { Block } from "@/types";
import type { Highlighter } from "@/ui/highlight/highlighter";

const cache = new TTLCache<string, HunkTokens | null>({ ttl: 10 * 60 * 1000 });

/**
 * Returns the syntax and changed-word tokens of a diff, or `null` while there are none.
 *
 * @remarks
 * Tokens stay cached for a while after their last use. A diff of an unknown language never gets
 * any.
 *
 * @param diffDigest - identifies the lines of `blocks`
 * @param enabled - whether to compute missing tokens
 */
export function useTokens(
  highlighter: Highlighter,
  language: string,
  diffDigest: string,
  blocks: Block[],
  enabled: boolean,
): HunkTokens | null {
  const key = `${language}:${diffDigest}`;
  const [held, setHeld] = useState<{ key: string; tokens: HunkTokens | null }>();
  const tokens = held?.key === key ? held.tokens : undefined;
  const shownKey = useRef(key);

  useEffect(() => {
    shownKey.current = key;
  }, [key]);

  // Cached tokens are applied from here too, so that the text is drawn before them.
  useEffect(() => {
    if (tokens !== undefined) return;

    const apply = (received: HunkTokens | null) => {
      if (shownKey.current !== key) return;

      startTransition(() => setHeld({ key, tokens: received }));
    };
    const cached = cache.get(key);
    if (cached !== undefined) {
      apply(cached);
    } else if (enabled) {
      highlighter.requestTokens(language, blocks, apply);
    }
  }, [highlighter, language, key, blocks, enabled, tokens]);

  // Finally, tokens are kept in cache for later use.
  useEffect(
    () => () => {
      if (tokens !== undefined) {
        cache.set(key, tokens);
      }
    },
    [key, tokens],
  );

  return tokens ?? null;
}
