import * as fs from "node:fs";
import * as path from "node:path";
import type { RelevantFile } from "../types";

// ---------------------------------------------------------------------------
// Keyword-based relevance search (no Qdrant required)
// ---------------------------------------------------------------------------

/**
 * Given a user prompt, search the file tree for files that are likely relevant.
 * Uses keyword extraction + path/content matching.
 */
export async function findRelevantFiles(
  projectRoot: string,
  userPrompt: string,
  maxFiles = 8
): Promise<RelevantFile[]> {
  const keywords = extractKeywords(userPrompt);
  if (keywords.length === 0) return [];

  const results: Array<{ file: RelevantFile; score: number }> = [];

  const gitignorePatterns = loadGitignorePatterns(projectRoot);
  await searchDirectory(projectRoot, projectRoot, keywords, results, 0, 4, gitignorePatterns);

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, maxFiles).map(r => r.file);
}

// ---------------------------------------------------------------------------
// Keyword extraction
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set([
  "a", "an", "the", "in", "on", "at", "to", "for", "of", "and", "or",
  "but", "is", "are", "was", "were", "be", "been", "being", "have", "has",
  "had", "do", "does", "did", "will", "would", "could", "should", "may",
  "might", "must", "shall", "can", "this", "that", "these", "those",
  "i", "you", "he", "she", "it", "we", "they", "me", "him", "her", "us",
  "them", "my", "your", "his", "its", "our", "their", "what", "which",
  "who", "how", "when", "where", "why", "all", "any", "both", "each",
  "few", "more", "most", "other", "some", "such", "no", "nor", "not",
  "only", "own", "same", "so", "than", "too", "very", "just", "need",
  "want", "like", "make", "create", "add", "use", "get", "set", "run",
  "update", "change", "fix", "implement", "build", "write", "please",
  "help", "tell", "show", "give", "let", "now", "new", "also", "into",
]);

function extractKeywords(prompt: string): string[] {
  // Split on word boundaries, lowercase, filter stop words
  const words = prompt
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOP_WORDS.has(w));

  // Also extract camelCase / PascalCase parts
  const camelParts = prompt
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOP_WORDS.has(w));

  const allWords = [...new Set([...words, ...camelParts])];
  const stems: string[] = [];
  for (const w of allWords) {
    if (w.startsWith("authenticat")) stems.push("auth");
  }

  return [...new Set([...allWords, ...stems])];
}

// ---------------------------------------------------------------------------
// .gitignore support (mirrors file-tree.ts)
// ---------------------------------------------------------------------------

function loadGitignorePatterns(projectRoot: string): RegExp[] {
  const gitignorePath = path.join(projectRoot, ".gitignore");
  if (!fs.existsSync(gitignorePath)) return [];

  try {
    const content = fs.readFileSync(gitignorePath, "utf-8");
    return content
      .split("\n")
      .map(line => line.trim())
      .filter(line => line && !line.startsWith("#"))
      .map(pattern => {
        // Convert glob to loose regex
        const escaped = pattern
          .replace(/\./g, "\\.")
          .replace(/\*\*/g, ".*")
          .replace(/\*/g, "[^/]*")
          .replace(/\?/g, "[^/]");
        return new RegExp(escaped);
      });
  } catch {
    return [];
  }
}

function isGitignored(relPath: string, patterns: RegExp[]): boolean {
  return patterns.some(p => p.test(relPath));
}

// ---------------------------------------------------------------------------
// Directory walker
// ---------------------------------------------------------------------------

const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", ".next", ".cache",
  "__pycache__", ".venv", "venv", "target", "vendor", "coverage",
  ".turbo", ".vercel", ".netlify",
]);

const CODE_EXTENSIONS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "py", "rs", "go", "java", "kt",
  "rb", "php", "cs", "cpp", "c", "swift", "dart", "ex", "exs",
  "vue", "svelte", "astro", "sh", "bash", "sql", "md",
]);

async function searchDirectory(
  rootDir: string,
  currentDir: string,
  keywords: string[],
  results: Array<{ file: RelevantFile; score: number }>,
  depth: number,
  maxDepth: number,
  gitignorePatterns: RegExp[]
): Promise<void> {
  if (depth > maxDepth) return;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, fullPath);

    if (entry.name.startsWith(".")) continue;
    if (isGitignored(relPath, gitignorePatterns)) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await searchDirectory(rootDir, fullPath, keywords, results, depth + 1, maxDepth, gitignorePatterns);
    } else if (entry.isFile()) {
      const ext = entry.name.split(".").pop()?.toLowerCase() ?? "";
      if (!CODE_EXTENSIONS.has(ext)) continue;

      const score = scoreFile(relPath, entry.name, fullPath, keywords);
      if (score > 0) {
        results.push({
          file: {
            path: relPath,
            reason: buildReason(relPath, keywords, score),
            snippet: extractSnippet(fullPath, keywords),
          },
          score,
        });
      }
    }
  }
}

function scoreFile(relPath: string, fileName: string, fullPath: string, keywords: string[]): number {
  let score = 0;
  const lowerPath = relPath.toLowerCase();
  const lowerName = fileName.toLowerCase().replace(/\.[^.]+$/, ""); // strip ext

  for (const kw of keywords) {
    // Path match (higher weight)
    if (lowerPath.includes(kw)) score += 3;
    // Filename match (highest weight)
    if (lowerName === kw) score += 6;
    else if (lowerName.includes(kw)) score += 4;
  }

  // Content search (expensive, only if score > 0 already OR file is small)
  if (score > 0 || isSmallFile(fullPath)) {
    try {
      const stat = fs.statSync(fullPath);
      if (stat.size <= 100_000) {
        const content = fs.readFileSync(fullPath, "utf-8").toLowerCase();
        for (const kw of keywords) {
          if (content.includes(kw)) score += 1;
        }
      }
    } catch { /* ignore */ }
  }

  return score;
}

function isSmallFile(fullPath: string): boolean {
  try {
    return fs.statSync(fullPath).size <= 20_000;
  } catch {
    return false;
  }
}

function buildReason(relPath: string, keywords: string[], score: number): string {
  if (score >= 6) return `File name closely matches keywords`;
  if (score >= 3) return `Path contains relevant keywords`;
  return `Content references relevant terms`;
}

function extractSnippet(fullPath: string, keywords: string[]): string | undefined {
  try {
    const stat = fs.statSync(fullPath);
    if (stat.size > 50_000) return undefined;

    const content = fs.readFileSync(fullPath, "utf-8");
    const lines = content.split("\n");

    // Find first line containing any keyword
    for (const kw of keywords) {
      const idx = lines.findIndex(l => l.toLowerCase().includes(kw));
      if (idx >= 0) {
        const start = Math.max(0, idx - 2);
        const end = Math.min(lines.length, idx + 5);
        return lines.slice(start, end).join("\n").slice(0, 400);
      }
    }
  } catch { /* ignore */ }
  return undefined;
}
