import type {
  CodebaseContext,
} from "../types";

// ---------------------------------------------------------------------------
// Context summary (used for logging/debugging)
// ---------------------------------------------------------------------------

/**
 * Returns a one-liner summary for logging/debugging.
 */
export function summarizeContext(ctx: CodebaseContext): string {
  const name = ctx.keyFiles.projectName ?? "unknown project";
  const stack = ctx.keyFiles.techStack.slice(0, 3).join(", ") || "unknown stack";
  const files = ctx.filetree.totalFiles;
  const relevant = ctx.relevantFiles.length;
  return `${name} (${stack}) — ${files} files, ${relevant} relevant matched`;
}
