import type { UserMessage, Part } from "@opencode-ai/sdk";
import type { PluginInput } from "@opencode-ai/plugin";
import type { PluginConfig } from "../types";
import { summarizeContext } from "../prompter/context-builder";
import { generateSuggestions } from "../prompter/suggest";
import { getCachedContext, setCachedContext, shouldEnhancePrompt, getMessageCount, setLastSuggestions } from "../cache";
import { buildCodebaseContext, enrichWithRelevantFiles } from "../pipeline";
import { formatSuggestions } from "../formatting";
import { extractTextFromParts, injectIntoParts } from "../utils/parts";

// ---------------------------------------------------------------------------
// chat.message — main intercept hook
// ---------------------------------------------------------------------------

export function createChatMessageHook(
  projectRoot: string,
  config: PluginConfig,
  ctx: PluginInput
) {
  return async (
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
        config,
        ctx.client,
        sessionId,
        agentProfile
      );

      if (result.suggestions.length === 0) return;

      // Cache suggestions for the interactive picker tool
      setLastSuggestions(sessionId, result.suggestions);

      // ---------------------------------------------------------------
      // 4. Format and prepend suggestions to the user's message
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
  };
}
