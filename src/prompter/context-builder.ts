import type {
  CodebaseContext,
  FiletreeSummary,
  KeyFileSummary,
  RelevantFile,
} from "../types";

// ---------------------------------------------------------------------------
// Context assembly
// ---------------------------------------------------------------------------

/**
 * Assembles a concise, LLM-friendly codebase context block from the 
 * individual analysis results.
 */
export function buildContextString(ctx: CodebaseContext): string {
  const parts: string[] = [];

  // Project identity
  const { keyFiles: kf, filetree: ft } = ctx;
  const projectName = kf.projectName ?? ft.rootDir.split("/").pop() ?? "unknown";
  const desc = kf.projectDescription ? ` — ${kf.projectDescription}` : "";
  parts.push(`PROJECT: ${projectName}${desc}`);

  // Tech stack
  if (kf.techStack.length > 0) {
    parts.push(`STACK: ${kf.techStack.join(", ")}`);
  }

  // Structure
  const structParts: string[] = [];
  structParts.push(`${ft.totalFiles} files`);
  if (ft.topDirs.length > 0) {
    structParts.push(`top dirs: ${ft.topDirs.slice(0, 6).join(", ")}`);
  }
  if (ft.hasSrcDir) structParts.push("has src/");
  if (ft.hasTestDir) structParts.push("has test/");
  parts.push(`STRUCTURE: ${structParts.join(" | ")}`);

  // Languages (top 4)
  if (ft.languageStats.length > 0) {
    const langStr = ft.languageStats
      .slice(0, 4)
      .map(l => `${l.language} (${l.count} files)`)
      .join(", ");
    parts.push(`LANGUAGES: ${langStr}`);
  }

  // Key dependencies (top 10)
  if (kf.dependencies.length > 0) {
    parts.push(`KEY DEPS: ${kf.dependencies.slice(0, 10).join(", ")}`);
  }

  // Scripts
  if (Object.keys(kf.scripts).length > 0) {
    const scriptNames = Object.keys(kf.scripts).slice(0, 8).join(", ");
    parts.push(`SCRIPTS: ${scriptNames}`);
  }

  // Config files found
  if (ft.configFiles.length > 0) {
    parts.push(`CONFIG FILES: ${ft.configFiles.slice(0, 8).join(", ")}`);
  }

  // Relevant files (matched to user query)
  if (ctx.relevantFiles.length > 0) {
    parts.push("");
    parts.push("RELEVANT FILES (matched to your query):");
    for (const rf of ctx.relevantFiles) {
      const snippet = rf.snippet
        ? `\n    ${rf.snippet.split("\n").slice(0, 3).join("\n    ")}`
        : "";
      parts.push(`  - ${rf.path} (${rf.reason})${snippet}`);
    }
  }

  // Key file excerpts
  const excerptEntries = Object.entries(kf.rawExcerpts);
  if (excerptEntries.length > 0) {
    parts.push("");
    parts.push("KEY FILE EXCERPTS:");
    for (const [filename, content] of excerptEntries) {
      if (filename === "README.md") {
        // Only include first 500 chars of README
        parts.push(`--- ${filename} (excerpt) ---`);
        parts.push(content.slice(0, 500));
      }
    }
  }

  return parts.join("\n");
}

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
