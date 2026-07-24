import type { CodebaseContext, PluginConfig, FiletreeSummary, KeyFileSummary } from "../types";
import { scanFileTree } from "../analyzer/file-tree";
import { readKeyFiles } from "../analyzer/key-files";
import { findRelevantFiles } from "../analyzer/relevance";
import { isQdrantAvailable, queryQdrant, collectionName } from "../analyzer/qdrant";
import { getProjectCache, setProjectCache } from "../cache";

// ---------------------------------------------------------------------------
// Codebase analysis pipeline
// ---------------------------------------------------------------------------

export async function buildCodebaseContext(
  projectRoot: string,
  userPrompt: string,
  config: PluginConfig,
  _sessionId: string
): Promise<CodebaseContext> {
  // Check project-level disk cache first (survives restarts, 1-hour TTL)
  let filetree: FiletreeSummary;
  let keyFiles: KeyFileSummary;

  const cached = getProjectCache(projectRoot);
  if (cached) {
    filetree = cached.filetree;
    keyFiles = cached.keyFiles;
    console.log("[opencode-promptimize] Loaded from project cache");
  } else {
    // Run file-tree scan and key-file reads in parallel
    [filetree, keyFiles] = await Promise.all([
      scanFileTree({ projectRoot, maxDepth: config.scanDepth }),
      readKeyFiles(projectRoot, config.maxFileSize, config.maxContextChars),
    ]);
    // Persist to disk for next startup
    setProjectCache(projectRoot, filetree, keyFiles);
  }

  // Find relevant files (keyword + optional Qdrant)
  const relevantFiles = await findRelevantFilesWithFallback(
    projectRoot,
    userPrompt,
    config
  );

  return { projectRoot, filetree, keyFiles, relevantFiles, indexedAt: Date.now() };
}

export async function enrichWithRelevantFiles(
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
