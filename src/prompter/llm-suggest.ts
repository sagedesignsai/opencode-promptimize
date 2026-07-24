import type { CodebaseContext, PromptSuggestion, PluginConfig } from "../types";

// ---------------------------------------------------------------------------
// LLM-powered suggestion enhancement via child session
// ---------------------------------------------------------------------------

const DEFAULT_MODEL = { providerID: "anthropic", modelID: "claude-3-5-haiku" };

/**
 * Attempts to generate suggestions using an LLM child session.
 * Returns null on any failure (timeout, parse error, SDK error).
 * The caller is responsible for falling back to template suggestions.
 */
export async function generateLLMSuggestions(
  userPrompt: string,
  codebaseCtx: CodebaseContext,
  suggestionCount: number,
  recentHistory: string[],
  config: PluginConfig,
  client: any, // SDK client from PluginInput
  sessionID: string
): Promise<PromptSuggestion[] | null> {
  let childSessionId: string | null = null;

  try {
    // 1. Create ephemeral child session
    const createResp = await client.session.create({
      body: { parentID: sessionID, title: "promptimize-suggest" },
    });
    childSessionId = createResp.data.id;

    // 2. Build the prompt
    const promptText = buildPrompt(userPrompt, codebaseCtx, suggestionCount, recentHistory);

    // 3. Parse model config: "providerID/modelID" or use default
    const model = parseModelConfig(config.suggestionModel);

    // 4. Call LLM with hard timeout
    const response = await withTimeout(
      client.session.prompt({
        path: { id: childSessionId },
        body: {
          model,
          system: SYSTEM_PROMPT,
          tools: {}, // no tool access, pure reasoning
          parts: [{ type: "text", text: promptText }],
        },
      }),
      config.llmTimeout
    );

    // 5. Extract text from response
    const text = extractResponseText(response);
    if (!text) return null;

    // 6. Parse JSON from response
    return parseSuggestionsJSON(text, suggestionCount);
  } catch {
    return null;
  } finally {
    // 7. Always clean up child session
    if (childSessionId) {
      try {
        await client.session.delete({ path: { id: childSessionId } });
      } catch { /* cleanup is best-effort */ }
    }
  }
}

// ---------------------------------------------------------------------------
// Prompt construction
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are a prompt engineering expert for software developers. Your job is to rewrite vague or generic prompts into specific, actionable, codebase-aware prompts.

Rules:
- Preserve the user's original intent — never change what they're trying to do
- Add specificity about files, functions, and behaviors based on the codebase context
- Each suggestion should take a DIFFERENT approach (e.g., one focused on implementation, one on testing, one on architecture)
- Keep prompts concise — no more than 2-3 sentences each
- Do NOT include boilerplate like "Follow existing patterns" — be specific about WHICH patterns
- Return ONLY a JSON array, no markdown fences, no explanation`;

function buildPrompt(
  userPrompt: string,
  ctx: CodebaseContext,
  count: number,
  history: string[]
): string {
  const parts: string[] = [];

  // Conversation history (if available)
  if (history.length > 0) {
    parts.push("CONVERSATION HISTORY (recent):");
    parts.push(history.join("\n"));
    parts.push("");
  }

  // Codebase context
  parts.push("CODEBASE CONTEXT:");
  const name = ctx.keyFiles.projectName ?? "the project";
  const stack = ctx.keyFiles.techStack.slice(0, 5).join(", ") || "unknown stack";
  parts.push(`Project: ${name}`);
  parts.push(`Stack: ${stack}`);
  parts.push(`Files: ${ctx.filetree.totalFiles} total, top dirs: ${ctx.filetree.topDirs.slice(0, 6).join(", ")}`);

  if (ctx.relevantFiles.length > 0) {
    parts.push(`Relevant files for this request:`);
    for (const rf of ctx.relevantFiles.slice(0, 8)) {
      parts.push(`  - ${rf.path} (${rf.reason})`);
    }
  }

  if (ctx.keyFiles.dependencies.length > 0) {
    parts.push(`Key deps: ${ctx.keyFiles.dependencies.slice(0, 10).join(", ")}`);
  }

  parts.push("");
  parts.push(`USER PROMPT: "${userPrompt}"`);
  parts.push("");
  parts.push(`Generate ${count} refined versions of this prompt. Each should be specific, actionable, and tailored to this codebase.`);
  parts.push(`Return a JSON array of ${count} objects with keys: "title", "prompt", "rationale".`);

  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

function extractResponseText(response: any): string | null {
  // The response from session.prompt() has { info, parts }
  const parts = response?.parts ?? response?.data?.parts;
  if (!Array.isArray(parts)) return null;

  for (const part of parts) {
    if (part.type === "text" && typeof part.text === "string") {
      return part.text;
    }
  }
  return null;
}

export function parseSuggestionsJSON(text: string, expectedCount: number): PromptSuggestion[] | null {
  try {
    // Try direct JSON parse first
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return normalizeSuggestions(parsed, expectedCount);
    }
  } catch { /* not valid JSON, try extraction */ }

  // Fallback: extract JSON array from markdown fences or raw text
  const jsonMatch = text.match(/\[[\s\S]*?\]/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return normalizeSuggestions(parsed, expectedCount);
      }
    } catch { /* extraction failed */ }
  }

  return null;
}

function normalizeSuggestions(raw: any[], expectedCount: number): PromptSuggestion[] | null {
  const suggestions: PromptSuggestion[] = [];
  for (const item of raw) {
    if (
      typeof item === "object" &&
      item !== null &&
      typeof item.title === "string" &&
      typeof item.prompt === "string" &&
      typeof item.rationale === "string"
    ) {
      suggestions.push({
        title: item.title,
        prompt: item.prompt,
        rationale: item.rationale,
      });
    }
  }
  return suggestions.length > 0 ? suggestions.slice(0, expectedCount) : null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseModelConfig(modelStr?: string): { providerID: string; modelID: string } {
  if (!modelStr) return DEFAULT_MODEL;
  // Format: "providerID/modelID" or just "modelID"
  const parts = modelStr.split("/");
  if (parts.length === 2) {
    return { providerID: parts[0]!, modelID: parts[1]! };
  }
  return { providerID: DEFAULT_MODEL.providerID, modelID: modelStr };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`LLM timeout after ${ms}ms`)), ms)
    ),
  ]);
}
