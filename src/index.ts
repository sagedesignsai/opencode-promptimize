/**
 * opencode-promptimize
 *
 * An opencode plugin that intercepts your initial prompt, understands your
 * codebase via a fast file-tree scan (+ optional Qdrant semantic search),
 * and injects a set of highly focused, agent-engineered prompt suggestions
 * before the LLM processes your original request.
 *
 * @see https://github.com/YOUR_USERNAME/opencode-promptimize
 */

import type { Plugin, PluginInput } from "@opencode-ai/plugin";
import { tool } from "@opencode-ai/plugin/tool";
import type { UserMessage, Part, Event as SdkEvent } from "@opencode-ai/sdk";
import type { Model as ModelV2 } from "@opencode-ai/sdk/v2";
import { loadConfig } from "./types";
import { scanFileTree } from "./analyzer/file-tree";
import { readKeyFiles } from "./analyzer/key-files";
import { findRelevantFiles } from "./analyzer/relevance";
import {
  isQdrantAvailable,
  queryQdrant,
  collectionName,
} from "./analyzer/qdrant";
import { summarizeContext } from "./prompter/context-builder";
import { generateSuggestions } from "./prompter/suggest";
import {
  getCachedContext,
  setCachedContext,
  shouldEnhancePrompt,
  getMessageCount,
  invalidateSession,
  getProjectCache,
  setProjectCache,
  setLastSuggestions,
  getLastSuggestions,
} from "./cache";
import type { CodebaseContext, PluginConfig, FiletreeSummary, KeyFileSummary } from "./types";

// ---------------------------------------------------------------------------
// Plugin entry point
// ---------------------------------------------------------------------------

const plugin: Plugin = async (ctx: PluginInput) => {
  const projectRoot = ctx.directory ?? process.cwd();
  const config: PluginConfig = loadConfig(projectRoot);

  console.log("[opencode-promptimize] Plugin loaded for:", projectRoot);

  return {
    // -------------------------------------------------------------------------
    // chat.message — main intercept hook
    // -------------------------------------------------------------------------
    "chat.message": async (
      input: {
        sessionID: string;
        agent?: string;
        model?: { providerID: string; modelID: string };
        messageID?: string;
        variant?: string;
      },
      output: { message: UserMessage; parts: Part[] }
    ) => {
      // Only act on user messages
      if (output.message.role !== "user") return;

      const sessionId = input.sessionID;
      const userContent = extractTextFromParts(output.parts);

      if (!userContent) return;

      // Decide whether to enhance this prompt
      if (!shouldEnhancePrompt(userContent, sessionId, config)) {
        return;
      }

      console.log(
        `[opencode-promptimize] Enhancing prompt (session: ${sessionId}, msg #${getMessageCount(sessionId) + 1})`
      );

      try {
        // ---------------------------------------------------------------
        // 1. Get or build codebase context
        // ---------------------------------------------------------------
        let codebaseCtx = getCachedContext(sessionId);

        if (!codebaseCtx) {
          codebaseCtx = await buildCodebaseContext(
            projectRoot,
            userContent,
            config,
            sessionId
          );
          setCachedContext(sessionId, codebaseCtx);
        } else {
          // Even with cached context, re-run relevance search per message
          codebaseCtx = await enrichWithRelevantFiles(
            codebaseCtx,
            userContent,
            config,
            sessionId
          );
        }

        console.log(
          `[opencode-promptimize] Context: ${summarizeContext(codebaseCtx)}`
        );

        // ---------------------------------------------------------------
        // 2. Fetch recent conversation history for better suggestions
        // ---------------------------------------------------------------
        let recentHistory: string[] = [];
        try {
          const resp = await ctx.client.session.messages({
            path: { id: sessionId },
            query: { limit: 10 },
          });
          if (resp.data && Array.isArray(resp.data)) {
            let totalChars = 0;
            const MAX_HISTORY_CHARS = 2000;
            recentHistory = resp.data
              .filter(
                (m: any) =>
                  m.info?.role === "user" || m.info?.role === "assistant"
              )
              .slice(-5)
              .reduce<string[]>((acc, m: any) => {
                const role = m.info?.role ?? "unknown";
                const text = (m.parts ?? [])
                  .filter(
                    (p: any) => p.type === "text" && typeof p.text === "string"
                  )
                  .map((p: any) => p.text)
                  .join("\n");
                if (text && totalChars + text.length < MAX_HISTORY_CHARS) {
                  totalChars += text.length;
                  acc.push(`[${role}]: ${text}`);
                }
                return acc;
              }, []);
          }
        } catch {
          // History unavailable — proceed without it
        }

        // ---------------------------------------------------------------
        // 3. Generate suggestions
        // ---------------------------------------------------------------
        const agentProfile: { maxSuggestions?: number; focus?: string } | undefined = input.agent
          ? config.agentProfiles[input.agent] as { maxSuggestions?: number; focus?: string } | undefined
          : undefined;

        const result = await generateSuggestions(
          userContent,
          codebaseCtx,
          config.suggestions,
          recentHistory,
          agentProfile
        );

        if (result.suggestions.length === 0) return;

        // Cache suggestions for the interactive picker tool
        setLastSuggestions(sessionId, result.suggestions);

        // ---------------------------------------------------------------
        // 4. Format and prepend suggestions to the user's message
        //    (enriched context is injected into the user's content before LLM processing)
        // ---------------------------------------------------------------
        if (config.interactivePicker) {
          // Interactive mode: inject a compact prompt that references the pick tool
          const agentLabel = input.agent ? ` (agent: ${input.agent})` : "";
          const pickPrompt = `> 🎯 **opencode-promptimize**${agentLabel} — Found ${result.suggestions.length} suggestion(s) for your prompt.\n> Use the \`promptimize.pick\` tool to select one (1-${result.suggestions.length}), or proceed with your original request.\n>\n${result.suggestions.map((s, i) => `> ${i + 1}. **${s.title}** — ${s.rationale}`).join("\n")}\n\n---\n*Use \`promptimize.pick\` with a choice number, or continue with your original request.*`;
          injectIntoParts(output.parts, pickPrompt);
        } else {
          const suggestionBlock = formatSuggestions(result.suggestions, input.agent);
          injectIntoParts(output.parts, suggestionBlock);
        }

        // ---------------------------------------------------------------
        // 5. Show TUI toast notification (non-critical)
        // ---------------------------------------------------------------
        try {
          await ctx.client.tui.showToast({
            body: {
              title: "opencode-promptimize",
              message: `${result.suggestions.length} suggestion(s) injected`,
              variant: "info",
              duration: 3000,
            },
          });
        } catch { /* toast is non-critical */ }
      } catch (e) {
        console.error("[opencode-promptimize] Error during enhancement:", e);
        // Fail silently — original message passes through unchanged
      }
    },

    // -------------------------------------------------------------------------
    // event — clean up cache on session deletion
    // -------------------------------------------------------------------------
    event: async (input: { event: SdkEvent }) => {
      if (input.event.type === "session.deleted") {
        // The SDK's Event union should narrow to EventSessionDeleted here, but
        // TS inference across large discriminated unions can be fragile. Use a
        // safe cast to access the nested properties.
        const evt = input.event as { type: string; properties?: { info?: { id?: string } } };
        if (evt.properties?.info?.id) {
          invalidateSession(evt.properties.info.id);
        }
      }
    },

    // -------------------------------------------------------------------------
    // experimental.provider.small_model — wire up suggestionModel config
    // -------------------------------------------------------------------------
    "experimental.provider.small_model": async (_input, output) => {
      if (config.suggestionModel) {
        // Parse "provider/model" format (e.g. "anthropic/claude-haiku-3")
        const [providerID, modelID] = config.suggestionModel.split("/");
        if (providerID && modelID) {
          // The hook expects a full ModelV2, but the runtime resolves the
          // complete model object from providerID + modelID. We provide the
          // identifying fields and let the system fill in the rest.
          output.model = { id: modelID, name: modelID, providerID } as ModelV2;
        }
      }
    },

    // -------------------------------------------------------------------------
    // shell.env — inject environment variables into shell commands
    // -------------------------------------------------------------------------
    "shell.env": async (input, output) => {
      output.env["PROMPTIMIZE_PROJECT_ROOT"] = projectRoot;
      output.env["PROMPTIMIZE_SESSION_ID"] = input.sessionID ?? "";
    },

    // -------------------------------------------------------------------------
    // experimental.session.compacting — inject project summary into compacted context
    // -------------------------------------------------------------------------
    "experimental.session.compacting": async (input, output) => {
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
    },

    // -------------------------------------------------------------------------
    // tool — custom promptimize tool for codebase scanning
    // -------------------------------------------------------------------------
    tool: {
      promptimize: tool({
        description:
          "Scan the current project codebase and return a summary of the project structure, key files, and relevant context. Use this to understand the project before making changes.",
        args: {},
        execute: async (_args, _context) => {
          const filetree = scanFileTree({ projectRoot, maxDepth: config.scanDepth });
          const keyFiles = readKeyFiles(projectRoot, config.maxFileSize, config.maxContextChars);
          const [ft, kf] = await Promise.all([filetree, keyFiles]);
          const summary = buildSummaryString(ft, kf);
          return summary;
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
    },
  };
};

export default plugin;

// ---------------------------------------------------------------------------
// Codebase analysis pipeline
// ---------------------------------------------------------------------------

async function buildCodebaseContext(
  projectRoot: string,
  userPrompt: string,
  config: PluginConfig,
  _sessionId: string
): Promise<CodebaseContext> {
  // Check project-level disk cache first (survives restarts, 1-hour TTL)
  let filetree: FiletreeSummary;
  let keyFiles: KeyFileSummary;

  const cached = getProjectCache(projectRoot);
  if (cached) {
    filetree = cached.filetree;
    keyFiles = cached.keyFiles;
    console.log("[opencode-promptimize] Loaded from project cache");
  } else {
    // Run file-tree scan and key-file reads in parallel
    [filetree, keyFiles] = await Promise.all([
      scanFileTree({ projectRoot, maxDepth: config.scanDepth }),
      readKeyFiles(projectRoot, config.maxFileSize, config.maxContextChars),
    ]);
    // Persist to disk for next startup
    setProjectCache(projectRoot, filetree, keyFiles);
  }

  // Find relevant files (keyword + optional Qdrant)
  const relevantFiles = await findRelevantFilesWithFallback(
    projectRoot,
    userPrompt,
    config
  );

  return {
    projectRoot,
    filetree,
    keyFiles,
    relevantFiles,
    indexedAt: Date.now(),
  };
}

async function enrichWithRelevantFiles(
  ctx: CodebaseContext,
  userPrompt: string,
  config: PluginConfig,
  _sessionId: string
): Promise<CodebaseContext> {
  const relevantFiles = await findRelevantFilesWithFallback(
    ctx.projectRoot,
    userPrompt,
    config
  );
  return { ...ctx, relevantFiles };
}

async function findRelevantFilesWithFallback(
  projectRoot: string,
  userPrompt: string,
  config: PluginConfig
) {
  // Try Qdrant first (semantic search)
  if (await isQdrantAvailable(config.qdrant)) {
    const colName = collectionName(config.qdrant.collectionPrefix, projectRoot);
    const qdrantResults = await queryQdrant(userPrompt, colName, config.qdrant);
    if (qdrantResults.length > 0) return qdrantResults;
  }

  // Fallback to keyword search
  return findRelevantFiles(projectRoot, userPrompt);
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function formatSuggestions(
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

/**
 * Extract user text content from a parts array (SDK-style).
 * Returns the concatenated text of all TextPart entries, joined by newlines.
 */
function extractTextFromParts(
  parts: Part[]
): string {
  return parts
    .filter((p): p is Part & { type: "text"; text: string } => p.type === "text" && typeof (p as any).text === "string")
    .map((p) => (p as { text: string }).text)
    .join("\n");
}

/**
 * Inject enriched text into a parts array (SDK-style).
 * Always unshifts a new synthetic TextPart, preserving the original user text.
 */
function injectIntoParts(
  parts: Part[],
  enrichedText: string
): void {
  const ref = parts[0] ?? { id: "", sessionID: "", messageID: "" };
  parts.unshift({
    id: `promptimize-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    sessionID: ref.sessionID,
    messageID: ref.messageID,
    type: "text",
    text: enrichedText,
    synthetic: true,
  } as Part);
}

// ---------------------------------------------------------------------------
// buildSummaryString — produces a human-readable summary for the tool output
// ---------------------------------------------------------------------------

function buildSummaryString(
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
