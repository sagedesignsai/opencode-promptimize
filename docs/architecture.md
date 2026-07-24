# Architecture

## How It Works

```
User types initial prompt
         |
         v
chat.message hook fires
         |
         v
Only user messages? ──No──> Pass through unchanged
         |
        Yes
         |
         v
shouldEnhancePrompt()? ──No──> Pass through unchanged
  (specificity, first-message, length, question checks)
         |
        Yes
         |
         v
Session cache hit? ──Yes──> Enrich with fresh relevant files only
         |                   (re-run relevance search with new prompt)
        No
         |
         v
Project disk cache hit? ──Yes──> Load filetree + keyFiles from disk
         |                       (.promptimize-cache.json, 1-hour TTL)
        No
         |
         v
   Promise.all([
     scanFileTree()        <--- file-tree.ts (with .gitignore)
     readKeyFiles()        <--- key-files.ts (manifests, README, etc.)
   ])
   + persist to .promptimize-cache.json
         |
         v
findRelevantFilesWithFallback()
  ├── Qdrant available? ──Yes──> queryQdrant()
  └── No ──> keyword search (relevance.ts)
         |
         v
Fetch recent conversation history (last 5 messages, 2000-char budget)
         |
         v
Get agent profile from config (maxSuggestions, focus)
         |
         v
generateSuggestions() ── template-based, NO LLM call
  ├── Template 1: Context-enriched original prompt
  ├── Template 2: Targeted (constrained to relevant files)
  └── Template 3: Architecture-first (review structure before changes)
         |
         v
Cache suggestions (for promptimize.pick tool)
         |
         v
interactivePicker?
  ├── Yes ──> Inject compact selection prompt referencing promptimize.pick tool
  └── No  ──> Inject full formatted suggestion block
         |
         v
Show TUI toast: "N suggestion(s) injected"
         |
         v
LLM sees enriched prompt with codebase-aware suggestions
```

---

## File Structure

```
opencode-promptimize/
├── src/
│   ├── index.ts                  # Plugin entry — slim orchestrator (41 lines)
│   │                             #   wires all hooks and tools together
│   ├── types.ts                  # Zod config schema + shared types + loadConfig()
│   ├── cache.ts                  # Session cache (10-min TTL), project disk cache (1-hour TTL),
│   │                             #   suggestion cache, heuristics (shouldEnhancePrompt)
│   ├── hooks/                    # One module per SDK hook (factory pattern)
│   │   ├── chat-message.ts       # Main intercept — analysis, suggestions, injection, toast
│   │   ├── event.ts              # Session deletion → cache cleanup
│   │   ├── small-model.ts        # suggestionModel → experimental.provider.small_model
│   │   ├── shell-env.ts          # PROMPTIMIZE_PROJECT_ROOT, PROMPTIMIZE_SESSION_ID
│   │   └── session-compacting.ts # Inject project summary after compaction
│   ├── tools/
│   │   └── index.ts              # promptimize (scan) + promptimize.pick (select) tools
│   ├── pipeline/
│   │   └── index.ts              # buildCodebaseContext, enrichWithRelevantFiles,
│   │                             #   findRelevantFilesWithFallback
│   ├── formatting/
│   │   └── index.ts              # formatSuggestions (markdown), buildSummaryString (tool output)
│   ├── utils/
│   │   └── parts.ts              # extractTextFromParts, injectIntoParts (SDK helpers)
│   ├── analyzer/
│   │   ├── file-tree.ts          # Recursive depth-limited scan with .gitignore support
│   │   ├── key-files.ts          # Reads package.json, Cargo.toml, go.mod, pyproject.toml,
│   │   │                         #   requirements.txt, README.md, ARCHITECTURE.md
│   │   ├── relevance.ts          # Keyword-based file relevance search with .gitignore support
│   │   └── qdrant.ts             # Optional Qdrant semantic search (dynamic import)
│   ├── prompter/
│   │   ├── context-builder.ts    # Assembles CodebaseContext into a formatted text block
│   │   └── suggest.ts            # Template-based suggestion engine (no LLM calls)
│   ├── index.test.ts             # Unit tests
│   └── assets/
│       └── images/               # Static brand assets
├── docs/                         # Documentation
│   ├── architecture.md           # This file — flow diagram, file structure, SDK hooks
│   ├── configuration.md          # Full config reference
│   ├── features.md               # Feature documentation
│   └── contributing.md           # Development guide
├── assets/
│   ├── cover.png                 # README cover banner
│   └── logo.png                  # README logo
├── dist/                         # Build output (ESM + sourcemaps)
├── opencode.json                 # Example opencode config (loads this plugin)
├── opencode-promptimize.json     # Example plugin config
├── package.json
└── tsconfig.json
```

---

## SDK Hooks Used

The plugin leverages the following opencode SDK hooks:

| Hook | Purpose |
|---|---|
| `chat.message` | Main entry point — intercepts user messages, runs analysis, injects suggestions |
| `event` | Listens for session lifecycle events to manage cache state |
| `shell.env` | Injects `PROMPTIMIZE_PROJECT_ROOT` and `PROMPTIMIZE_SESSION_ID` into shell commands |
| `experimental.session.compacting` | Preserves project context after session compaction |
| `small_model` | Configurable model override for suggestion generation |
| `tools` | Registers `promptimize` and `promptimize.pick` custom tools |

---

## Qdrant Integration

The plugin optionally integrates with [Qdrant](https://qdrant.tech) for semantic file search:

- **Auto-detection:** When `qdrant.enabled` is `"auto"`, the plugin pings the Qdrant server on startup and gracefully falls back to keyword search if unavailable.
- **Dynamic import:** The Qdrant client is loaded via dynamic `import()` so it's only pulled in when needed — zero dependency cost when disabled.
- **Collection naming:** Collection names are derived deterministically from the project root path using the configured `collectionPrefix`, ensuring no collisions between projects.
- **Fallback chain:** `Qdrant available → queryQdrant() → keyword search (relevance.ts)`. The user never needs to handle the fallback manually.

### Setting Up Qdrant

```bash
# Start Qdrant with Docker
docker run -p 6333:6333 qdrant/qdrant
```

The plugin will pick it up automatically on next session start.
