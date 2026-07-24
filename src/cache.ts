import type { CodebaseContext, PluginConfig, FiletreeSummary, KeyFileSummary } from "./types.ts";
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";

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
// Project-level disk cache for codebase analysis (survives restarts)
// Stores filetree + keyFiles keyed by project root, persisted to disk.
// ---------------------------------------------------------------------------

interface ProjectCacheEntry {
  filetree: FiletreeSummary;
  keyFiles: KeyFileSummary;
  indexedAt: number;
}

/** 1-hour TTL for project cache */
const PROJECT_TTL_MS = 60 * 60 * 1000;

function getProjectCachePath(projectRoot: string): string {
  return path.join(projectRoot, ".promptimize-cache.json");
}

export function getProjectCache(
  projectRoot: string
): { filetree: FiletreeSummary; keyFiles: KeyFileSummary } | null {
  const cachePath = getProjectCachePath(projectRoot);
  try {
    if (!fs.existsSync(cachePath)) return null;
    const raw = fs.readFileSync(cachePath, "utf-8");
    const entry: ProjectCacheEntry = JSON.parse(raw);
    if (Date.now() - entry.indexedAt > PROJECT_TTL_MS) {
      try { fs.unlinkSync(cachePath); } catch { /* ignore */ }
      return null;
    }
    return { filetree: entry.filetree, keyFiles: entry.keyFiles };
  } catch {
    return null;
  }
}

export function setProjectCache(
  projectRoot: string,
  filetree: FiletreeSummary,
  keyFiles: KeyFileSummary
): void {
  const cachePath = getProjectCachePath(projectRoot);
  const entry: ProjectCacheEntry = { filetree, keyFiles, indexedAt: Date.now() };
  try {
    fs.writeFileSync(cachePath, JSON.stringify(entry, null, 2), "utf-8");
  } catch (e) {
    console.warn("[opencode-promptimize] Failed to write project cache:", e);
  }
}

// ---------------------------------------------------------------------------
// In-memory cache for last-generated suggestions (per session)
// Used by the interactive picker tool
// ---------------------------------------------------------------------------

const suggestionsCache = new Map<string, Array<{ title: string; prompt: string; rationale: string }>>();

export function setLastSuggestions(
  sessionId: string,
  suggestions: Array<{ title: string; prompt: string; rationale: string }>
): void {
  suggestionsCache.set(sessionId, suggestions);
}

export function getLastSuggestions(
  sessionId: string
): Array<{ title: string; prompt: string; rationale: string }> | undefined {
  return suggestionsCache.get(sessionId);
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
