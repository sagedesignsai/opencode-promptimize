import type { CodebaseContext, PromptSuggestion, SuggestionResult } from "../types";
import { buildContextString } from "./context-builder";

// ---------------------------------------------------------------------------
// Prompt engineering system prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are an expert AI prompt engineer specialising in autonomous coding agent prompts. 
Your task is to analyse a codebase context and a user's initial (often vague) intent, then generate highly specific, actionable prompts that will help an AI coding agent execute the task precisely.

RULES for generated prompts:
1. Reference ACTUAL file paths, function names, and module names from the codebase context
2. Specify the exact scope: what to modify, what NOT to touch
3. Include relevant technical constraints (framework, patterns, conventions visible in the code)
4. Be specific enough that the agent can work autonomously without clarifying questions
5. Each prompt should represent a distinct approach or interpretation of the user's intent
6. Keep each prompt concise but complete (2-5 sentences)
7. Never invent file paths or APIs that aren't in the context — say "in the relevant file" if unsure

OUTPUT FORMAT (JSON only, no markdown):
{
  "suggestions": [
    {
      "title": "Short title (max 8 words)",
      "prompt": "The complete, refined prompt text",
      "rationale": "Why this interpretation of the user's intent (1 sentence)"
    }
  ]
}`;

// ---------------------------------------------------------------------------
// Suggestion generator
// ---------------------------------------------------------------------------

/**
 * Calls the opencode LLM client to generate N refined, codebase-aware prompts
 * based on the user's original intent and the codebase context.
 */
export async function generateSuggestions(
  userPrompt: string,
  codebaseCtx: CodebaseContext,
  client: LLMClient,
  suggestionCount: number
): Promise<SuggestionResult> {
  const contextStr = buildContextString(codebaseCtx);

  const userMessage = `CODEBASE CONTEXT:
${contextStr}

USER'S ORIGINAL PROMPT:
"${userPrompt}"

Generate exactly ${suggestionCount} refined, specific prompts for this codebase. Return JSON only.`;

  try {
    const response = await client.complete({
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
      temperature: 0.4,
      maxTokens: 1500,
    });

    const parsed = parseResponse(response);
    return {
      suggestions: parsed.slice(0, suggestionCount),
      context: codebaseCtx,
    };
  } catch (e) {
    console.error("[opencode-promptimize] LLM call failed:", e);
    // Return a graceful fallback
    return {
      suggestions: [buildFallbackSuggestion(userPrompt, codebaseCtx)],
      context: codebaseCtx,
    };
  }
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

function parseResponse(raw: string): PromptSuggestion[] {
  // Strip markdown code fences if present
  const cleaned = raw
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/\s*```\s*$/m, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed.suggestions)) {
      return parsed.suggestions.filter(isValidSuggestion);
    }
  } catch {
    // Try to extract JSON object from surrounding text
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (Array.isArray(parsed.suggestions)) {
          return parsed.suggestions.filter(isValidSuggestion);
        }
      } catch { /* fall through */ }
    }
  }

  console.warn("[opencode-promptimize] Could not parse LLM response as JSON");
  return [];
}

function isValidSuggestion(s: unknown): s is PromptSuggestion {
  return (
    typeof s === "object" &&
    s !== null &&
    typeof (s as PromptSuggestion).title === "string" &&
    typeof (s as PromptSuggestion).prompt === "string" &&
    typeof (s as PromptSuggestion).rationale === "string"
  );
}

function buildFallbackSuggestion(
  userPrompt: string,
  ctx: CodebaseContext
): PromptSuggestion {
  const name = ctx.keyFiles.projectName ?? "the project";
  const stack = ctx.keyFiles.techStack.slice(0, 2).join(" and ") || "the existing stack";
  return {
    title: "Original prompt with context",
    prompt: `In ${name} (${stack}): ${userPrompt}. Follow the existing code patterns and conventions in the repository. Ensure changes are consistent with the project structure.`,
    rationale: "Fallback: original prompt enriched with basic project context",
  };
}

// ---------------------------------------------------------------------------
// LLM client interface (opencode SDK abstraction)
// ---------------------------------------------------------------------------

export interface LLMMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface LLMCompleteOptions {
  system?: string;
  messages: LLMMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface LLMClient {
  complete(opts: LLMCompleteOptions): Promise<string>;
}

/**
 * Creates an LLM client wrapper around the opencode SDK client.
 * OpenCode exposes the current model/provider through ctx.client.
 */
export function createLLMClient(opencodeClient: OpencodeClient): LLMClient {
  return {
    async complete(opts: LLMCompleteOptions): Promise<string> {
      try {
        const chatOpts: {
          system?: string;
          messages: LLMMessage[];
          temperature?: number;
          max_tokens?: number;
        } = {
          messages: opts.messages,
          temperature: opts.temperature ?? 0.4,
          max_tokens: opts.maxTokens ?? 1500,
        };

        if (opts.system !== undefined) {
          chatOpts.system = opts.system;
        }

        const rawResult = await opencodeClient.chat(chatOpts);
        const result = rawResult as any;

        if (typeof result === "string") return result;
        if (result?.content) return result.content;
        if (result?.choices?.[0]?.message?.content) {
          return result.choices[0].message.content;
        }
        throw new Error("Unexpected response shape from opencode client");
      } catch (e) {
        throw new Error(`LLM completion failed: ${e}`);
      }
    },
  };
}

// Minimal type for the opencode SDK client
interface OpencodeClient {
  chat(opts: {
    system?: string;
    messages: LLMMessage[];
    temperature?: number;
    max_tokens?: number;
  }): Promise<unknown>;
}
