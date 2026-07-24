import * as fs from "node:fs";
import * as path from "node:path";
import type { FiletreeSummary, LanguageStat } from "../types";

// ---------------------------------------------------------------------------
// Language detection map
// ---------------------------------------------------------------------------

const EXT_TO_LANG: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TypeScript (React)",
  js: "JavaScript",
  jsx: "JavaScript (React)",
  mjs: "JavaScript",
  cjs: "JavaScript",
  py: "Python",
  rs: "Rust",
  go: "Go",
  java: "Java",
  kt: "Kotlin",
  rb: "Ruby",
  php: "PHP",
  cs: "C#",
  cpp: "C++",
  c: "C",
  h: "C/C++ Header",
  swift: "Swift",
  dart: "Dart",
  lua: "Lua",
  ex: "Elixir",
  exs: "Elixir",
  hs: "Haskell",
  ml: "OCaml",
  clj: "Clojure",
  scala: "Scala",
  vue: "Vue",
  svelte: "Svelte",
  astro: "Astro",
  mdx: "MDX",
  md: "Markdown",
  sql: "SQL",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  fish: "Shell",
  yaml: "YAML",
  yml: "YAML",
  json: "JSON",
  toml: "TOML",
  tf: "Terraform",
  dockerfile: "Docker",
};

// Directories to always skip
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".svn",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".output",
  "__pycache__",
  ".venv",
  "venv",
  ".env",
  "env",
  ".cache",
  "coverage",
  ".nyc_output",
  "target",  // Rust
  ".cargo",
  ".gradle",
  "vendor",  // Go / PHP
  "Pods",    // iOS
  ".expo",
  ".turbo",
  ".vercel",
  ".netlify",
  "tmp",
  "temp",
]);

// Config / key files to specifically track
const CONFIG_FILE_PATTERNS = [
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "Gemfile",
  "composer.json",
  "pom.xml",
  "build.gradle",
  "tsconfig.json",
  "jsconfig.json",
  ".eslintrc",
  ".eslintrc.json",
  ".eslintrc.js",
  ".prettierrc",
  "vite.config.ts",
  "vite.config.js",
  "next.config.ts",
  "next.config.js",
  "webpack.config.js",
  "rollup.config.js",
  "astro.config.mjs",
  "tailwind.config.ts",
  "tailwind.config.js",
  "drizzle.config.ts",
  "prisma/schema.prisma",
  "docker-compose.yml",
  "docker-compose.yaml",
  "Dockerfile",
  ".env.example",
  ".env.local",
  "README.md",
  "ARCHITECTURE.md",
  "CONTRIBUTING.md",
];

export interface ScanOptions {
  maxDepth: number;
  projectRoot: string;
}

interface ScanState {
  fileCount: number;
  dirCount: number;
  extCounts: Map<string, number>;
  topDirs: string[];
  configFiles: string[];
  hasSrcDir: boolean;
  hasTestDir: boolean;
}

/**
 * Walk the project directory tree (up to maxDepth), collecting stats.
 * Respects common ignore patterns without requiring .gitignore parsing.
 */
export async function scanFileTree(opts: ScanOptions): Promise<FiletreeSummary> {
  const state: ScanState = {
    fileCount: 0,
    dirCount: 0,
    extCounts: new Map(),
    topDirs: [],
    configFiles: [],
    hasSrcDir: false,
    hasTestDir: false,
  };

  // Load .gitignore patterns if present
  const gitignorePatterns = loadGitignorePatterns(opts.projectRoot);

  await walkDir(opts.projectRoot, opts.projectRoot, 0, opts.maxDepth, state, gitignorePatterns);

  // Build language stats sorted by count desc
  const languageStats: LanguageStat[] = [];
  for (const [ext, count] of state.extCounts.entries()) {
    const lang = EXT_TO_LANG[ext];
    if (lang) {
      languageStats.push({ language: lang, extension: ext, count });
    }
  }
  languageStats.sort((a, b) => b.count - a.count);

  return {
    rootDir: opts.projectRoot,
    totalFiles: state.fileCount,
    totalDirs: state.dirCount,
    topDirs: state.topDirs.slice(0, 8),
    languageStats: languageStats.slice(0, 8),
    hasSrcDir: state.hasSrcDir,
    hasTestDir: state.hasTestDir,
    configFiles: state.configFiles,
  };
}

async function walkDir(
  rootDir: string,
  currentDir: string,
  depth: number,
  maxDepth: number,
  state: ScanState,
  gitignorePatterns: RegExp[]
): Promise<void> {
  if (depth > maxDepth) return;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return; // Permission denied or similar
  }

  for (const entry of entries) {
    const relPath = path.relative(rootDir, path.join(currentDir, entry.name));

    // Skip hidden files/dirs (except .env.example etc.)
    if (entry.name.startsWith(".") && !CONFIG_FILE_PATTERNS.includes(relPath)) {
      const isConfigDir = entry.name === ".opencode";
      if (!isConfigDir) continue;
    }

    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      if (isGitignored(relPath, gitignorePatterns)) continue;

      state.dirCount++;
      if (depth === 0) {
        state.topDirs.push(entry.name);
        if (entry.name === "src" || entry.name === "lib" || entry.name === "app") {
          state.hasSrcDir = true;
        }
        if (entry.name === "test" || entry.name === "tests" || entry.name === "__tests__" || entry.name === "spec") {
          state.hasTestDir = true;
        }
      }

      await walkDir(rootDir, path.join(currentDir, entry.name), depth + 1, maxDepth, state, gitignorePatterns);
    } else if (entry.isFile()) {
      if (isGitignored(relPath, gitignorePatterns)) continue;

      state.fileCount++;

      // Track extension
      const ext = entry.name.split(".").pop()?.toLowerCase() ?? "";
      if (ext) {
        state.extCounts.set(ext, (state.extCounts.get(ext) ?? 0) + 1);
      }

      // Check if it's a known config file
      if (CONFIG_FILE_PATTERNS.some(p => relPath === p || relPath.endsWith(p))) {
        state.configFiles.push(relPath);
      }
    }
  }
}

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
