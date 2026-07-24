import type { CodebaseContext, PromptSuggestion, SuggestionResult, PluginConfig } from "../types";
import { generateLLMSuggestions } from "./llm-suggest";

// ---------------------------------------------------------------------------
// Suggestion generator — LLM-first with template fallback
// ---------------------------------------------------------------------------

/**
 * Generates N refined, codebase-aware prompts.
 * 
 * When llmSuggestions is enabled, attempts LLM enhancement via a child session
 * with a 2s timeout. Falls back to template suggestions on any failure.
 */
export async function generateSuggestions(
  userPrompt: string,
  codebaseCtx: CodebaseContext,
  suggestionCount: number,
  recentHistory: string[],
  config: PluginConfig,
  client: any,       // SDK client from PluginInput
  sessionID: string,
  agentProfile?: { maxSuggestions?: number; focus?: string }
): Promise<SuggestionResult> {
  const effectiveCount = agentProfile?.maxSuggestions ?? suggestionCount ?? 3;

  // Try LLM enhancement first
  if (config.llmSuggestions) {
    const llmResult = await generateLLMSuggestions(
      userPrompt,
      codebaseCtx,
      effectiveCount,
      recentHistory,
      config,
      client,
      sessionID
    );
    if (llmResult && llmResult.length > 0) {
      return { suggestions: llmResult, context: codebaseCtx };
    }
  }

  // Fallback: template suggestions
  const suggestions = generateTemplateSuggestions(
    userPrompt,
    codebaseCtx,
    effectiveCount,
    agentProfile?.focus
  );
  return { suggestions, context: codebaseCtx };
}

// ---------------------------------------------------------------------------
// Template suggestion engine (fallback)
// ---------------------------------------------------------------------------

function generateTemplateSuggestions(
  userPrompt: string,
  ctx: CodebaseContext,
  count: number,
  focus?: string
): PromptSuggestion[] {
  const name = ctx.keyFiles.projectName ?? "the project";
  const stack =
    ctx.keyFiles.techStack.slice(0, 3).join(", ") || "the existing tech stack";
  const relevantPaths = ctx.relevantFiles.slice(0, 5).map((f) => f.path);
  const topDirs = ctx.filetree.topDirs.slice(0, 4).join(", ");

  // Build a focus prefix hint based on agent profile
  const focusHint = getFocusHint(focus);

  const suggestions: PromptSuggestion[] = [];

  // Truncate user prompt for titles to avoid absurdly long labels
  const shortPrompt = userPrompt.length > 50 ? userPrompt.slice(0, 47) + "..." : userPrompt;

  // Suggestion 1: Context-enriched original prompt
  suggestions.push({
    title: `${shortPrompt} with codebase context`,
    prompt: `${focusHint}In ${name} (${stack}): ${userPrompt}. Follow existing patterns in the codebase${
      relevantPaths.length > 0
        ? `. Key files: ${relevantPaths.join(", ")}`
        : ""
    }. Ensure changes are consistent with the project structure and conventions.`,
    rationale: `Enriches your request with ${name}'s tech stack and relevant file paths`,
  });

  // Suggestion 2: Targeted approach using relevant files
  if (relevantPaths.length > 0) {
    suggestions.push({
      title: `Targeted ${shortPrompt}`,
      prompt: `${focusHint}${userPrompt} in ${name}. Focus on these files: ${relevantPaths.join(
        ", "
      )}. Use the existing patterns visible in these files. Do not modify files outside this scope unless absolutely necessary.`,
      rationale: `Focuses on the ${relevantPaths.length} most relevant files for your request`,
    });
  }

  // Suggestion 3: Architecture-aware approach
  const topDirsHint = topDirs ? `(top dirs: ${topDirs})` : "";
  suggestions.push({
    title: `${shortPrompt} (architecture-first)`,
    prompt: `${focusHint}Before implementing "${userPrompt}" in ${name} (${stack}), first review the project structure${topDirsHint ? " " + topDirsHint : ""} and existing conventions. Then implement changes that fit naturally into the codebase architecture. List any files you plan to modify before proceeding.`,
    rationale:
      "Promotes architectural consistency by reviewing structure before changes",
  });

  return suggestions.slice(0, count);
}

/**
 * Returns a framing hint string based on the agent focus profile.
 * Appended to the beginning of suggestion prompts.
 */
function getFocusHint(focus?: string): string {
  switch (focus) {
    case "implementation":
      return "[Focus: precise, step-by-step implementation] ";
    case "review":
      return "[Focus: code quality, correctness, and edge cases] ";
    case "architecture":
      return "[Focus: system design, patterns, and scalability] ";
    case "exploration":
      return "[Focus: understanding the broader codebase and trade-offs] ";
    default:
      return "";
  }
}
