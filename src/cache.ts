import type { CodebaseContext, PluginConfig } from "./types.ts";

// ---------------------------------------------------------------------------
// Per-session cache for codebase context
// Avoids re-scanning on every message within the same session
// ---------------------------------------------------------------------------

interface CacheEntry {
  context: CodebaseContext;
  createdAt: number;
  messageCount: number;
}

const sessionCache = new Map<string, CacheEntry>();

/** 10-minute TTL per session entry */
const TTL_MS = 10 * 60 * 1000;

export function getCachedContext(sessionId: string): CodebaseContext | null {
  const entry = sessionCache.get(sessionId);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > TTL_MS) {
    sessionCache.delete(sessionId);
    return null;
  }
  return entry.context;
}

export function setCachedContext(sessionId: string, context: CodebaseContext): void {
  const existing = sessionCache.get(sessionId);
  sessionCache.set(sessionId, {
    context,
    createdAt: Date.now(),
    messageCount: (existing?.messageCount ?? 0) + 1,
  });
}

export function getMessageCount(sessionId: string): number {
  return sessionCache.get(sessionId)?.messageCount ?? 0;
}

export function invalidateSession(sessionId: string): void {
  sessionCache.delete(sessionId);
}

export function clearAllCache(): void {
  sessionCache.clear();
}

// ---------------------------------------------------------------------------
// Heuristic: should we run prompt enhancement for this message?
// ---------------------------------------------------------------------------

export function shouldEnhancePrompt(
  userMessage: string,
  sessionId: string,
  config: PluginConfig
): boolean {
  // Skip if already very specific (contains file paths)
  if (config.skipIfAlreadySpecific && isAlreadySpecific(userMessage)) {
    return false;
  }

  // Skip if firstMessageOnly and this isn't the first message
  if (config.firstMessageOnly && getMessageCount(sessionId) > 0) {
    return false;
  }

  // Skip very short messages (likely follow-ups)
  if (userMessage.trim().length < 10) {
    return false;
  }

  // Skip if it looks like a question rather than a task
  const isQuestion = /^(what|how|why|when|where|who|can you|could you|explain|tell me|show me)\b/i.test(
    userMessage.trim()
  );
  if (isQuestion && config.firstMessageOnly) {
    return false;
  }

  return true;
}

/** Detect if the prompt already contains specific file paths or function refs */
function isAlreadySpecific(message: string): boolean {
  return (
    /[a-zA-Z0-9_/-]+\.[a-zA-Z]{1,5}/.test(message) || // contains a file path
    /`[^`]+`/.test(message) ||                          // contains backtick code
    /function\s+\w+|class\s+\w+/.test(message) ||       // mentions specific function/class
    message.length > 500                                  // very long, likely already detailed
  );
}
