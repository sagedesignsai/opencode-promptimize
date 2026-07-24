import type { QdrantConfig, RelevantFile } from "../types";

// ---------------------------------------------------------------------------
// Optional Qdrant integration
// Qdrant client is loaded dynamically so the plugin works without it
// ---------------------------------------------------------------------------

let qdrantAvailable: boolean | null = null;

/**
 * Check if Qdrant is reachable at the configured URL.
 * Result is cached for the process lifetime.
 */
export async function isQdrantAvailable(config: QdrantConfig): Promise<boolean> {
  if (config.enabled === "never") return false;
  if (qdrantAvailable !== null) return qdrantAvailable;

  if (config.enabled === "always") {
    qdrantAvailable = true;
    return true;
  }

  // "auto" — try a health-check ping
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${config.url}/healthz`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    qdrantAvailable = res.ok;
  } catch {
    qdrantAvailable = false;
  }

  if (qdrantAvailable) {
    console.log("[opencode-promptimize] Qdrant detected — semantic search enabled.");
  }
  return qdrantAvailable;
}

/**
 * Index files into Qdrant using fastembed (via Qdrant's built-in embedding support).
 * This is a best-effort operation — errors are logged but not fatal.
 */
export async function indexProjectInQdrant(
  projectRoot: string,
  collectionName: string,
  config: QdrantConfig
): Promise<boolean> {
  if (!await isQdrantAvailable(config)) return false;

  try {
    // Dynamic import to avoid hard dependency
    // @ts-ignore - optional dynamic import
    const { QdrantClient } = await import("@qdrant/js-client-rest");
    const client = new QdrantClient({ url: config.url });

    // Ensure collection exists (using fastembed via server-side embedding)
    const collections = await client.getCollections();
    const exists = collections.collections.some((c: { name: string }) => c.name === collectionName);

    if (!exists) {
      await client.createCollection(collectionName, {
        vectors: {
          size: 384, // all-MiniLM-L6-v2 dimension
          distance: "Cosine",
        },
      });
    }

    // TODO: In Phase 2, index file chunks here using fastembed
    // For now, return true to indicate Qdrant is available for search
    return true;
  } catch (e) {
    console.warn("[opencode-promptimize] Qdrant indexing failed:", e);
    qdrantAvailable = false;
    return false;
  }
}

/**
 * Query Qdrant for files semantically relevant to the user's prompt.
 * Falls back to empty array on any error.
 */
export async function queryQdrant(
  userPrompt: string,
  collectionName: string,
  config: QdrantConfig,
  topK = 6
): Promise<RelevantFile[]> {
  if (!await isQdrantAvailable(config)) return [];

  try {
    // @ts-ignore - optional dynamic import
    const { QdrantClient } = await import("@qdrant/js-client-rest");
    const client = new QdrantClient({ url: config.url });

    // Check collection exists
    const collections = await client.getCollections();
    if (!collections.collections.some((c: { name: string }) => c.name === collectionName)) {
      return [];
    }

    // TODO: Phase 2 — embed query with fastembed and search
    // For MVP this is a placeholder that returns empty results gracefully
    console.log(
      `[opencode-promptimize] Qdrant query ready (Phase 2 will add embedding): "${userPrompt.slice(0, 50)}..."`
    );
    return [];
  } catch (e) {
    console.warn("[opencode-promptimize] Qdrant query failed:", e);
    return [];
  }
}

/**
 * Derive a deterministic collection name from the project root path.
 */
export function collectionName(prefix: string, projectRoot: string): string {
  // Simple hash of the path
  let hash = 0;
  for (let i = 0; i < projectRoot.length; i++) {
    hash = ((hash << 5) - hash + projectRoot.charCodeAt(i)) >>> 0;
  }
  return `${prefix}-${hash.toString(16)}`;
}
