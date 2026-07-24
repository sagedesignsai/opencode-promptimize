import type { CodebaseContext } from "../types";
import { getCachedContext, getProjectCache } from "../cache";
import { summarizeContext } from "../prompter/context-builder";

// -------------------------------------------------------------------------
// experimental.session.compacting — inject project summary into compacted context
// -------------------------------------------------------------------------

export function createSessionCompactingHook(projectRoot: string) {
  return async (input: { sessionID: string }, output: { context: string[] }) => {
    // Get or build project context for the compacted session
    const cached = getCachedContext(input.sessionID);
    const fallback = getProjectCache(projectRoot);
    if (cached) {
      // Full CodebaseContext available — use directly
      const summary = "Project: " + projectRoot + "\n" + summarizeContext(cached);
      output.context.unshift(summary);
    } else if (fallback) {
      // Only filetree + keyFiles available — build a minimal CodebaseContext
      const minimalCtx: CodebaseContext = {
        projectRoot,
        filetree: fallback.filetree,
        keyFiles: fallback.keyFiles,
        relevantFiles: [],
        indexedAt: Date.now(),
      };
      const summary = "Project: " + projectRoot + "\n" + summarizeContext(minimalCtx);
      output.context.unshift(summary);
    }
  };
}
