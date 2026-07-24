import { z } from "zod";
import * as fs from "node:fs";
import * as path from "node:path";

// ---------------------------------------------------------------------------
// Plugin config schema
// ---------------------------------------------------------------------------

export const QdrantConfigSchema = z.object({
  enabled: z.enum(["auto", "always", "never"]).default("auto"),
  url: z.string().url().default("http://localhost:6333"),
  collectionPrefix: z.string().default("opencode-promptimize"),
});

export const PluginConfigSchema = z.object({
  /** Number of refined prompts to generate (1-10) */
  suggestions: z.number().int().min(1).max(10).default(3),
  /** Max file-tree depth to scan */
  scanDepth: z.number().int().min(1).max(10).default(5),
  /** Max size (bytes) of a single file to read for context */
  maxFileSize: z.number().int().default(50_000),
  /** Max total chars of key-file content to include in context */
  maxContextChars: z.number().int().default(8_000),
  /** Only suggest on the FIRST user message per session, not every message */
  firstMessageOnly: z.boolean().default(true),
  /** Qdrant configuration */
  qdrant: QdrantConfigSchema.default({}),
  /** Skip suggestion if user prompt already contains file paths */
  skipIfAlreadySpecific: z.boolean().default(true),
  /** Model for LLM suggestion enhancement (format: "providerID/modelID"). Falls back to auto-detected free model if not set. */
  suggestionModel: z.string().optional(),
  /** When true, auto-detect available free models (opencode/*, google/*, groq/*) before falling back to paid models */
  autoDetectFreeModels: z.boolean().optional().default(true),
  /** Agent-specific profiles that tailor suggestion behavior per agent */
  agentProfiles: z.record(z.string(), z.object({
    maxSuggestions: z.number().optional(),
    focus: z.enum(["implementation", "review", "architecture", "exploration"]).optional(),
  })).optional().default({}),
  /** Default max suggestions when no agent profile matches */
  defaultMaxSuggestions: z.number().optional().default(3),
  /** When true, inject a compact selection prompt instead of all suggestions, enabling the promptimize.pick tool */
  interactivePicker: z.boolean().optional().default(false),
  /** Enable LLM-powered suggestion enhancement via child session (2s timeout, template fallback) */
  llmSuggestions: z.boolean().optional().default(true),
  /** Max milliseconds to wait for LLM suggestion enhancement before falling back to templates */
  llmTimeout: z.number().int().min(500).max(10_000).optional().default(2000),
});

export type PluginConfig = z.infer<typeof PluginConfigSchema>;
export type QdrantConfig = z.infer<typeof QdrantConfigSchema>;

// ---------------------------------------------------------------------------
// Codebase analysis types
// ---------------------------------------------------------------------------

export interface FileTreeEntry {
  path: string;   // relative to project root
  type: "file" | "dir";
  size?: number;
}

export interface LanguageStat {
  language: string;
  extension: string;
  count: number;
}

export interface FiletreeSummary {
  rootDir: string;
  totalFiles: number;
  totalDirs: number;
  topDirs: string[];
  languageStats: LanguageStat[];
  hasSrcDir: boolean;
  hasTestDir: boolean;
  configFiles: string[];
}

export interface KeyFileSummary {
  projectName?: string;
  projectDescription?: string;
  techStack: string[];
  dependencies: string[];
  devDependencies: string[];
  scripts: Record<string, string>;
  rawExcerpts: Record<string, string>;
}

export interface RelevantFile {
  path: string;
  reason: string;
  snippet?: string | undefined;
}

export interface CodebaseContext {
  projectRoot: string;
  filetree: FiletreeSummary;
  keyFiles: KeyFileSummary;
  relevantFiles: RelevantFile[];
  indexedAt: number;
}

// ---------------------------------------------------------------------------
// Prompt suggestion types
// ---------------------------------------------------------------------------

export interface PromptSuggestion {
  title: string;
  prompt: string;
  rationale: string;
}

export interface SuggestionResult {
  suggestions: PromptSuggestion[];
  context: CodebaseContext;
}

// ---------------------------------------------------------------------------
// Config loading
// ---------------------------------------------------------------------------

export function loadConfig(projectRoot: string): PluginConfig {
  const configPaths = [
    path.join(projectRoot, ".opencode", "promptimize.json"),
    path.join(projectRoot, "opencode-promptimize.json"),
  ];

  for (const configPath of configPaths) {
    if (fs.existsSync(configPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(configPath, "utf-8"));
        return PluginConfigSchema.parse(raw);
      } catch (e) {
        console.warn(
          `[opencode-promptimize] Failed to parse config at ${configPath}:`,
          e
        );
      }
    }
  }

  return PluginConfigSchema.parse({});
}
