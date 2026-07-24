# src/analyzer/

## Responsibility

The analyzer module is responsible for project-ambient static analysis: it scans the file tree, extracts metadata from build configuration and manifest files, and performs keyword-based file relevance search. It provides the **structured project context** that feeds into the prompt construction pipeline. A secondary optional module (`qdrant.ts`) adds a vector-search path for semantic file retrieval, but the module is fully functional without it.

Four sub-responsibilities, each isolated in one file:

| File | Responsibility |
|---|---|
| `file-tree.ts` | Recursive depth-limited filesystem walk producing a `FiletreeSummary` (file/dir counts, language stats, top-level directory structure, config file paths). |
| `key-files.ts` | Manifest-oriented introspection: read `package.json`, `Cargo.toml`, `go.mod`, `pyproject.toml`, `requirements.txt`, `README.md`, `ARCHITECTURE.md`; infer tech stack; collect scripts and dependency lists within a configurable character budget. |
| `relevance.ts` | Zero-dependency keyword relevance search — extract keywords from a user prompt, walk the project tree up to depth 4, score files by path/filename/content match, return a ranked list of `RelevantFile` entries with snippets. |
| `qdrant.ts` | Optional Qdrant vector-DB integration: health-check / availability gating, collection creation with 384-dim cosine vectors, and placeholder query/index stubs for Phase 2 fastembed support. |

## Design

### Patterns

**Producer-consumer with `FiletreeSummary` / `KeyFileSummary` as value objects.**
Functions in this module produce summary objects (`FiletreeSummary`, `KeyFileSummary`, `RelevantFile[]`) that are consumed by the prompt builder. None of the functions mutate shared state — they accept a `projectRoot` path and return fresh results.

**Defensive I/O with silent catch.**
Every `readFileSync`, `statSync`, `readdirSync` call is wrapped in try/catch that returns a safe default (empty array, empty object, or `false`). Filesystem errors (permission denied, absent files, encoding issues) never propagate. This matches the plugin's resilience contract.

**Process-lifetime caching in `qdrant.ts`.**
`isQdrantAvailable()` caches its result in a module-level `let qdrantAvailable: boolean | null` — the health-check is performed at most once per process invocation. The `enabled` config enum (`"auto"` | `"always"` | `"never"`) short-circuits the health-check entirely.

**Configuration-driven constants.**
Patterns for skip-dirs, code extensions, config file names, stop words, and language maps are hardcoded as module-level `const` sets/arrays/maps. They are not user-configurable at runtime, which keeps the analyzer zero-config.

### Key Interfaces

```typescript
// file-tree.ts
interface ScanOptions { maxDepth: number; projectRoot: string; }
interface ScanState { fileCount; dirCount; extCounts: Map<string, number>; topDirs; configFiles; hasSrcDir; hasTestDir; }

// key-files.ts
interface PackageJson { name?; description?; dependencies?; devDependencies?; peerDependencies?; scripts?; keywords?; }
interface CargoToml { package?: { name?, description?, edition? }; dependencies?; }
interface PyProjectToml { project?: { name?, description?, dependencies? }; tool?: { poetry?: ... }; }
// Output type (imported from ../types): KeyFileSummary { techStack, dependencies, devDependencies, scripts, rawExcerpts, projectName?, projectDescription? }

// relevance.ts
// Output type (imported from ../types): RelevantFile { path, reason, snippet? }

// qdrant.ts
// Input type (imported from ../types): QdrantConfig { url: string; enabled: "auto" | "always" | "never"; }
```

### Notable Design Decisions

- **No parser dependencies.** `key-files.ts` uses `JSON.parse` for `package.json` and a homegrown `parseTomlBasic()` (section-only regex parser) for `Cargo.toml`. The TOML parser handles only `[section]` headers and `key = "value"` lines — inline tables, arrays, and multi-line strings are ignored.
- **`.gitignore` awareness in `file-tree.ts`.** `loadGitignorePatterns()` converts glob patterns to loose regex via a simple chain of `.replace()` calls before they're applied in `walkDir`. Patterns are tested with `RegExp.prototype.test()` — this is approximate (e.g., `**` becomes `.*` rather than a proper recursive glob).
- **`extractKeywords()` applies a single hardcoded stem rule:** any word starting with `"authenticat"` is stemmed to `"auth"`. All other stemming is absent; the system relies on the user's prompt containing exact substrings that appear in file paths or content.
- **Scoring in `relevance.ts`** uses three additive tiers: path match (+3), filename exact match (+6), filename substring match (+4), content match (+1). The content scan is only performed if the file already scored via path/name or is small (<20 KB), as an inexpensive guard.
- **Qdrant integration is entirely optional.** `@qdrant/js-client-rest` is loaded via dynamic `import()` (with `// @ts-ignore` to suppress the no-implicit-dependency warning). If the package is not installed, the import throws and catches, returning `false` or `[]` gracefully.

## Flow

### 1. File Tree Scan (`file-tree.ts`)

```
Caller
  │  scanFileTree({ maxDepth, projectRoot })
  │
  ▼
loadGitignorePatterns(projectRoot)  →  RegExp[]  (from .gitignore if present)
  │
  ▼
walkDir(root, root, depth=0, maxDepth, state, gitignorePatterns)
  │  for each entry:
  │    • skip if .gitignored
  │    • skip if hidden (except .opencode or known config files)
  │    ├── directory: SKIP_DIRS check → increment dirCount → track topDirs → recurse
  │    └── file: increment fileCount → track extension → check CONFIG_FILE_PATTERNS
  │
  ▼
Build LanguageStat[] from extCounts, sorted desc, top 8
  │
  ▼
Return FiletreeSummary { rootDir, totalFiles, totalDirs, topDirs[0..8], languageStats[0..8], hasSrcDir, hasTestDir, configFiles }
```

### 2. Key Files Reading (`key-files.ts`)

```
Caller
  │  readKeyFiles(projectRoot, maxFileSize, maxContextChars)
  │
  ▼
Sequential manifest probes (each guarded by fs.existsSync + try/catch):
  │
  ├── package.json  → JSON.parse → extract name, description, scripts,
  │                    dependencies[0..30], devDependencies[0..20],
  │                    inferStackFromPackageJson(pkg) → techStack[]
  │
  ├── Cargo.toml    → parseTomlBasic() → extract package.name, package.description
  │                    → push "Rust" to techStack
  │
  ├── go.mod        → scan for `module ` line → extract module path as projectName
  │                    → push "Go" to techStack
  │
  ├── pyproject.toml → push "Python" to techStack (content excerpt only)
  │
  ├── requirements.txt → push "Python" only if not already present, extract dep names
  │
  ├── README.md     → first 2000 chars as excerpt; extract projectName from first H1 (#)
  │
  └── ARCHITECTURE.md → first 1500 chars as excerpt
  │
  ▼
Raw excerpts are accumulated under a total maxContextChars budget.
Return KeyFileSummary { projectName?, projectDescription?, techStack[], dependencies[], devDependencies[], scripts, rawExcerpts }
```

### 3. Keyword Relevance Search (`relevance.ts`)

```
Caller
  │  findRelevantFiles(projectRoot, userPrompt, maxFiles=8)
  │
  ▼
extractKeywords(prompt)
  │  1. lowercase, split on non-word chars, filter len>=3 & !STOP_WORDS
  │  2. camelCase-split on case transitions, repeat filter
  │  3. hardcode stem: "authenticat*" → "auth"
  │  4. deduplicate → string[]
  │
  ▼  (if keywords empty, return [])
  │
searchDirectory(root, root, keywords, results, depth=0, maxDepth=4)
  │  skip hidden files, SKIP_DIRS
  │  only process CODE_EXTENSIONS
  │  for each qualifying file:
  │    score = scoreFile(relPath, fileName, fullPath, keywords)
  │      • path substring match  → +3 per keyword
  │      • filename exact match   → +6 per keyword
  │      • filename contains      → +4 per keyword
  │      • content match (files <100 KB) → +1 per keyword
  │    if score > 0: push { file: { path, reason, snippet? }, score }
  │
  ▼
Sort results by score desc, slice(0, maxFiles), map to RelevantFile[]
Return RelevantFile[]
```

### 4. Qdrant Integration (`qdrant.ts`)

```
Caller
  │  isQdrantAvailable(config)
  │    └─ return cached result OR
  │       "always" → true
  │       "never"  → false
  │       "auto"   → fetch(config.url + "/healthz", 2s timeout)
  │                  cache + return result
  │
  │  indexProjectInQdrant(projectRoot, collectionName, config)
  │    └─ dynamic import("@qdrant/js-client-rest")
  │       → create collection with vectors { size: 384, distance: "Cosine" }
  │       → TODO Phase 2: embed and index file chunks
  │
  │  queryQdrant(userPrompt, collectionName, config, topK=6)
  │    └─ check health + collection existence → TODO Phase 2 → return []
  │       (placeholder for future embedding-based search)
  │
  │  collectionName(prefix, projectRoot)
  │    └─ djb2 hash of projectRoot → "${prefix}-${hash.toString(16)}"
```

## Integration

### Dependencies (internal)

All four files import types from `../types`:

```typescript
import type { FiletreeSummary, LanguageStat } from "../types";   // file-tree.ts
import type { KeyFileSummary } from "../types";                   // key-files.ts
import type { RelevantFile } from "../types";                     // relevance.ts, qdrant.ts
import type { QdrantConfig, RelevantFile } from "../types";       // qdrant.ts
```

The `FiletreeSummary`, `KeyFileSummary`, and `RelevantFile` types are the **output contracts** that connect this module to the prompt builder.

### Dependencies (external)

- **Node.js stdlib only** for three of four files: `fs`, `path` (synchronous I/O throughout — these run at startup, not in a hot path).
- **`qdrant.ts`** has an optional dynamic dependency on `@qdrant/js-client-rest` — imported at runtime, not at module load time. Missing package degrades gracefully.
- **No npm dependencies** for `file-tree.ts`, `key-files.ts`, or `relevance.ts`.

### Consumers (known callers)

Based on the project structure, this module is consumed by:

1. **Prompt builder / context assembler** — calls `scanFileTree()` and `readKeyFiles()` to produce the structured project summary embedded in every prompt.
2. **Orchestrator / agent dispatch** — calls `findRelevantFiles()` to augment the prompt with file snippets relevant to the user's query.
3. **Indexing / setup phase** — optionally calls `isQdrantAvailable()` and `indexProjectInQdrant()` during plugin initialization to prepare the vector search backend.
4. **Search pipeline** — optionally calls `queryQdrant()` as a higher-recall alternative to `findRelevantFiles()`, though the Qdrant path is currently a Phase 2 stub.

### Integration Pattern

The module follows a **pull-based integration**: consumers invoke functions directly and synchronously (barring the `async` keyword for filesystem I/O). There is no event bus, no dependency injection, and no plugin hook registration within this module. Results are plain value objects — the module does not cache or memoize its outputs (except `isQdrantAvailable` in `qdrant.ts`). Each call re-reads from disk.
