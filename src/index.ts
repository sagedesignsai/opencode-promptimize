/**
 * opencode-promptimize
 *
 * An opencode plugin that intercepts your initial prompt, understands your
 * codebase via a fast file-tree scan (+ optional Qdrant semantic search),
 * and injects a set of highly focused, agent-engineered prompt suggestions
 * before the LLM processes your original request.
 *
 * @see https://github.com/sagedesignsai/opencode-promptimize
 */

import type { Plugin, PluginInput } from "@opencode-ai/plugin";
import { loadConfig } from "./types";
import { createChatMessageHook } from "./hooks/chat-message";
import { createEventHook } from "./hooks/event";
import { createSmallModelHook } from "./hooks/small-model";
import { createShellEnvHook } from "./hooks/shell-env";
import { createSessionCompactingHook } from "./hooks/session-compacting";
import { createPromptimizeTools } from "./tools";

// ---------------------------------------------------------------------------
// Plugin entry point — slim orchestrator that wires all hooks together
// ---------------------------------------------------------------------------

const plugin: Plugin = async (ctx: PluginInput) => {
  const projectRoot = ctx.directory ?? process.cwd();
  const config = loadConfig(projectRoot);

  console.log("[opencode-promptimize] Plugin loaded for:", projectRoot);

  return {
    "chat.message": createChatMessageHook(projectRoot, config, ctx),
    event: createEventHook(),
    "experimental.provider.small_model": createSmallModelHook(config),
    "shell.env": createShellEnvHook(projectRoot),
    "experimental.session.compacting": createSessionCompactingHook(projectRoot),
    tool: createPromptimizeTools(projectRoot, config),
  };
};

export default plugin;
