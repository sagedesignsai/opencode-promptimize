import { tool } from "@opencode-ai/plugin/tool";
import type { PluginConfig } from "../types";
import { scanFileTree } from "../analyzer/file-tree";
import { readKeyFiles } from "../analyzer/key-files";
import { getLastSuggestions } from "../cache";
import { buildSummaryString } from "../formatting";

// -------------------------------------------------------------------------
// tool — custom promptimize tools for codebase scanning and suggestion picking
// -------------------------------------------------------------------------

export function createPromptimizeTools(projectRoot: string, config: PluginConfig): Record<string, any> {
  return {
    promptimize: tool({
      description:
        "Scan the current project codebase and return a summary of the project structure, key files, and relevant context. Use this to understand the project before making changes.",
      args: {},
      execute: async (_args, _context) => {
        const filetree = scanFileTree({ projectRoot, maxDepth: config.scanDepth });
        const keyFiles = readKeyFiles(projectRoot, config.maxFileSize, config.maxContextChars);
        const [ft, kf] = await Promise.all([filetree, keyFiles]);
        return buildSummaryString(ft, kf);
      },
    }),
    "promptimize.pick": tool({
      description:
        "Select a specific prompt suggestion by number (1-N). Use after opencode-promptimize presents suggestions.",
      args: { choice: tool.schema.number().describe("The suggestion number to select (1-indexed)") },
      execute: async (args, context) => {
        const suggestions = getLastSuggestions(context.sessionID);
        if (!suggestions || suggestions.length === 0) {
          return "No suggestions available. Run the prompt first.";
        }
        if (typeof args.choice !== "number" || args.choice < 1 || args.choice > suggestions.length) {
          return `Invalid choice. Available: 1-${suggestions.length}`;
        }
        const selected = suggestions[args.choice - 1]!;
        return `Selected suggestion #${args.choice}: **${selected.title}**\n\n${selected.prompt}\n\n*Use this refined prompt to guide your implementation.*`;
      },
    }),
  };
}
