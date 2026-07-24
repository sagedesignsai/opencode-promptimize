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
import { generateSuggestions, createLLMClient } from "./prompter/suggest";
import {
  getCachedContext,
  setCachedContext,
  shouldEnhancePrompt,
  getMessageCount,
  invalidateSession,
} from "./cache";
import type { CodebaseContext, PluginConfig } from "./types";

// ---------------------------------------------------------------------------
// Plugin entry point
// ---------------------------------------------------------------------------

export default async (ctx: OpencodePluginContext) => {
  const projectRoot = ctx.directory ?? process.cwd();
  const config: PluginConfig = loadConfig(projectRoot);

  console.log("[opencode-promptimize] Plugin loaded for:", projectRoot);

  return {
    // -------------------------------------------------------------------------
    // chat.message — main intercept hook
    // -------------------------------------------------------------------------
    "chat.message": async (
      { sessionId }: { sessionId: string },
      message: ChatMessage
    ) => {
      // Only act on user messages
      if (message.role !== "user") return;

      const userContent =
        typeof message.content === "string"
          ? message.content
          : extractTextContent(message.content);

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
        // 2. Generate suggestions
        // ---------------------------------------------------------------
        const llmClient = createLLMClient(ctx.client);
        const result = await generateSuggestions(
          userContent,
          codebaseCtx,
          llmClient,
          config.suggestions
        );

        if (result.suggestions.length === 0) return;

        // ---------------------------------------------------------------
        // 3. Format and prepend suggestions to the conversation
        //    (injected as an assistant message before the user's turn)
        // ---------------------------------------------------------------
        const suggestionBlock = formatSuggestions(result.suggestions, userContent);

        // Inject via the message.content (prepend to current message)
        // This appends the codebase-aware suggestions as context for the LLM
        const enrichedContent = `${suggestionBlock}\n\n---\n\n**Original request:**\n${userContent}`;

        if (typeof message.content === "string") {
          message.content = enrichedContent;
        } else {
          // Handle multi-part content (text blocks)
          injectIntoContentParts(message.content, enrichedContent);
        }
      } catch (e) {
        console.error("[opencode-promptimize] Error during enhancement:", e);
        // Fail silently — original message passes through unchanged
      }
    },

    // -------------------------------------------------------------------------
    // session.created — clean up cache on new sessions
    // -------------------------------------------------------------------------
    event: ({ event }: { event: { type: string; sessionId?: string } }) => {
      if (event.type === "session.deleted" && event.sessionId) {
        invalidateSession(event.sessionId);
      }
    },
  };
};

// ---------------------------------------------------------------------------
// Codebase analysis pipeline
// ---------------------------------------------------------------------------

async function buildCodebaseContext(
  projectRoot: string,
  userPrompt: string,
  config: PluginConfig,
  _sessionId: string
): Promise<CodebaseContext> {
  // Run file-tree scan and key-file reads in parallel
  const [filetree, keyFiles] = await Promise.all([
    scanFileTree({ projectRoot, maxDepth: config.scanDepth }),
    readKeyFiles(projectRoot, config.maxFileSize, config.maxContextChars),
  ]);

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
  originalPrompt: string
): string {
  const lines: string[] = [
    `> 🎯 **opencode-promptimize** — Here are ${suggestions.length} refined, codebase-aware prompts based on your request:`,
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

function extractTextContent(
  content: ContentPart[] | string
): string {
  if (typeof content === "string") return content;
  return content
    .filter((p): p is TextPart => p.type === "text")
    .map(p => p.text)
    .join(" ");
}

function injectIntoContentParts(
  content: ContentPart[],
  enrichedText: string
): void {
  const firstTextIdx = content.findIndex(p => p.type === "text");
  if (firstTextIdx >= 0) {
    (content[firstTextIdx] as TextPart).text = enrichedText;
  } else {
    content.unshift({ type: "text", text: enrichedText });
  }
}

// ---------------------------------------------------------------------------
// Type stubs for opencode plugin context
// (Real types come from @opencode-ai/plugin)
// ---------------------------------------------------------------------------

interface TextPart {
  type: "text";
  text: string;
}

type ContentPart = TextPart | { type: string; [key: string]: unknown };

interface ChatMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string | ContentPart[];
}

interface OpencodePluginContext {
  /** Current project metadata */
  project: {
    root: string;
    name?: string;
  };
  /** OpenCode SDK client (used to call the LLM) */
  client: {
    chat(opts: {
      system?: string;
      messages: Array<{ role: string; content: string }>;
      temperature?: number;
      max_tokens?: number;
    }): Promise<unknown>;
  };
  /** Bun shell API */
  $: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<{ stdout: string; stderr: string }>;
  /** Current working directory */
  directory: string;
  /** Git worktree path */
  worktree?: string;
}
