import type { CodebaseContext, PromptSuggestion, PluginConfig } from "../types";

// ---------------------------------------------------------------------------
// LLM-powered suggestion enhancement via child session
// ---------------------------------------------------------------------------

/**
 * Free models available on OpenCode Zen (no API key required).
 * Checked in priority order when autoDetectFreeModels is enabled.
 * @see https://opencode.ai/docs/models/
 */
const FREE_MODEL_PRIORITY: Array<{ providerID: string; modelID: string }> = [
  { providerID: "opencode", modelID: "big-pickle" },
  { providerID: "opencode", modelID: "gpt-5-nano" },
  { providerID: "opencode", modelID: "nemotron-3-super-free" },
  { providerID: "opencode", modelID: "mimo-v2-pro-free" },
  { providerID: "google", modelID: "gemini-2.5-flash" },
  { providerID: "groq", modelID: "llama-3.1-8b-instant" },
];

/** Last-resort fallback when no free model is detected */
const FALLBACK_MODEL = { providerID: "opencode", modelID: "big-pickle" };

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
    // 1. Resolve model (user config → auto-detect free → fallback)
    const model = await resolveModel(config, client);

    // 2. Create ephemeral child session
    const createResp = await client.session.create({
      body: { parentID: sessionID, title: "promptimize-suggest" },
    });
    childSessionId = createResp.data.id;

    // 3. Build the prompt
    const promptText = buildPrompt(userPrompt, codebaseCtx, suggestionCount, recentHistory);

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
// Model resolution
// ---------------------------------------------------------------------------

function parseModelConfig(modelStr?: string): { providerID: string; modelID: string } | null {
  if (!modelStr) return null;
  const parts = modelStr.split("/");
  if (parts.length === 2) {
    return { providerID: parts[0]!, modelID: parts[1]! };
  }
  // Just a model ID without provider — assume opencode provider
  return { providerID: "opencode", modelID: modelStr };
}

/**
 * Resolve which model to use for LLM suggestions.
 *
 * Priority:
 *   1. User-configured `suggestionModel` (explicit override)
 *   2. Auto-detected free model (if `autoDetectFreeModels` is enabled)
 *   3. Fallback free model (opencode/big-pickle — no API key needed)
 */
async function resolveModel(
  config: PluginConfig,
  client: any
): Promise<{ providerID: string; modelID: string }> {
  // 1. Explicit user config wins always
  const explicit = parseModelConfig(config.suggestionModel);
  if (explicit) return explicit;

  // 2. Auto-detect a free model from available providers
  if (config.autoDetectFreeModels) {
    const detected = await detectFreeModel(client);
    if (detected) return detected;
  }

  // 3. Default free model (works after `opencode auth login --provider zen`)
  return FALLBACK_MODEL;
}

/**
 * Probe available providers and return the first free model that exists.
 * Silent on any error — auto-detection is best-effort.
 */
async function detectFreeModel(
  client: any
): Promise<{ providerID: string; modelID: string } | null> {
  try {
    const resp = await client.provider.list();
    const providers = resp?.data ?? resp;
    if (!Array.isArray(providers)) return null;

    // Build a set of available "providerID/modelID" strings for O(1) lookup
    const available = new Set<string>();
    for (const p of providers) {
      const pid = p.id ?? p.providerID;
      const models = p.models ?? {};
      if (typeof models === "object") {
        for (const mid of Object.keys(models)) {
          available.add(`${pid}/${mid}`);
        }
      }
    }

    // Return the first free model that's actually available
    for (const candidate of FREE_MODEL_PRIORITY) {
      if (available.has(`${candidate.providerID}/${candidate.modelID}`)) {
        console.log(
          `[opencode-promptimize] Auto-detected free model: ${candidate.providerID}/${candidate.modelID}`
        );
        return candidate;
      }
    }
  } catch {
    // Provider listing unavailable — fall through to default
  }
  return null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`LLM timeout after ${ms}ms`)), ms)
    ),
  ]);
}
