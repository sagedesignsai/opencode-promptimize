import type { FiletreeSummary, KeyFileSummary } from "../types";

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

export function formatSuggestions(
  suggestions: Array<{ title: string; prompt: string; rationale: string }>,
  agentName?: string
): string {
  const agentLabel = agentName ? ` (agent: ${agentName})` : "";
  const lines: string[] = [
    `> 🎯 **opencode-promptimize**${agentLabel} — Here are ${suggestions.length} refined, codebase-aware prompts based on your request:`,
    "",
  ];

  suggestions.forEach((s, i) => {
    lines.push(`### Option ${i + 1}: ${s.title}`);
    lines.push(`> *${s.rationale}*`);
    lines.push("");
    lines.push(s.prompt);
    lines.push("");
  });

  lines.push(`---`);
  lines.push(`*Using the most relevant option above, or proceed with your original request below.*`);

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// buildSummaryString — produces a human-readable summary for the tool output
// ---------------------------------------------------------------------------

export function buildSummaryString(
  ft: FiletreeSummary,
  kf: KeyFileSummary
): string {
  const lines: string[] = [];

  // Project identity
  const name = kf.projectName ?? "unknown project";
  const desc = kf.projectDescription ?? "";
  lines.push(`# ${name}`);
  if (desc) lines.push(`> ${desc}`);
  lines.push("");

  // File-tree overview
  lines.push("## Project Structure");
  lines.push(`- Total files: ${ft.totalFiles}`);
  lines.push(`- Total directories: ${ft.totalDirs}`);
  if (ft.topDirs.length > 0) {
    lines.push(`- Top-level directories: ${ft.topDirs.join(", ")}`);
  }
  if (ft.languageStats.length > 0) {
    const langSummary = ft.languageStats
      .slice(0, 8)
      .map((l) => `${l.language} (${l.count})`)
      .join(", ");
    lines.push(`- Languages: ${langSummary}`);
  }
  lines.push("");

  // Tech stack & dependencies
  if (kf.techStack.length > 0) {
    lines.push("## Tech Stack");
    lines.push(kf.techStack.join(", "));
    lines.push("");
  }

  if (kf.dependencies.length > 0) {
    lines.push("## Key Dependencies");
    lines.push(kf.dependencies.slice(0, 20).join(", "));
    lines.push("");
  }

  if (kf.devDependencies.length > 0) {
    lines.push("## Dev Dependencies");
    lines.push(kf.devDependencies.slice(0, 20).join(", "));
    lines.push("");
  }

  // Scripts
  if (Object.keys(kf.scripts).length > 0) {
    lines.push("## Scripts");
    for (const [script, cmd] of Object.entries(kf.scripts)) {
      lines.push(`- \`${script}\`: ${cmd}`);
    }
    lines.push("");
  }

  // Key file excerpts (truncated)
  const excerptKeys = Object.keys(kf.rawExcerpts);
  if (excerptKeys.length > 0) {
    lines.push("## Key File Excerpts");
    for (const filePath of excerptKeys) {
      const excerpt = kf.rawExcerpts[filePath];
      if (!excerpt) continue;
      lines.push(`### ${filePath}`);
      lines.push("```");
      lines.push(excerpt.length > 1000 ? excerpt.slice(0, 1000) + "\n...(truncated)" : excerpt);
      lines.push("```");
      lines.push("");
    }
  }

  return lines.join("\n");
}
