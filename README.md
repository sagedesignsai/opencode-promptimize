# opencode-promptimize

![opencode-promptimize Cover Banner](assets/cover.png)

<p align="center">
  <img src="assets/logo.png" alt="opencode-promptimize logo" width="160" />
</p>

> 🎯 An [opencode](https://opencode.ai) plugin that understands your codebase and transforms vague prompts into highly focused, agent-engineered instructions.

[![npm](https://img.shields.io/npm/v/opencode-promptimize)](https://www.npmjs.com/package/opencode-promptimize)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![opencode plugin](https://img.shields.io/badge/opencode-plugin-blue)](https://opencode.ai/docs/plugins)

## What it does

When you type a vague prompt like `"add auth"`, this plugin:

1. **Scans your codebase** — file structure, languages, dependencies, README
2. **Finds relevant files** — keyword search (+ optional Qdrant semantic search)
3. **Generates 3 refined prompts** using the same LLM you're already using — each referencing your actual file paths, patterns, and tech stack
4. **Injects the suggestions** before your original request, giving the agent precise, actionable instructions

**Before:**
> *"add authentication"*

**After (injected context):**
> **Option 1: JWT Auth with Prisma User Model**
> Add JWT-based authentication to the Express app in `src/server.ts`. Create a new `src/auth/` module with `login.ts` and `middleware.ts`. Use the existing `User` model in `prisma/schema.prisma`, follow the error-handling pattern in `src/api/users.ts`, and add auth routes under `/api/auth`. Do not modify existing routes.
>
> **Option 2: Session-based Auth (existing pattern)**  
> ...

---

## Installation

### Via `opencode.json` (recommended)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-promptimize"]
}
```

### Via local files

```bash
# Drop directly into your project's plugin folder
cp -r /path/to/opencode-promptimize .opencode/plugins/
```

Or globally:
```bash
cp -r /path/to/opencode-promptimize ~/.config/opencode/plugins/
```

---

## Configuration

Create `.opencode/promptimize.json` (or `opencode-promptimize.json` at project root):

```json
{
  "suggestions": 3,
  "firstMessageOnly": true,
  "skipIfAlreadySpecific": true,
  "scanDepth": 5,
  "qdrant": {
    "enabled": "auto",
    "url": "http://localhost:6333"
  }
}
```

| Option | Default | Description |
|---|---|---|
| `suggestions` | `3` | Number of refined prompts to generate (1–10) |
| `firstMessageOnly` | `true` | Only enhance the first message per session |
| `skipIfAlreadySpecific` | `true` | Skip if prompt already has file paths / code |
| `scanDepth` | `5` | Max directory depth for file-tree scan |
| `maxFileSize` | `50000` | Max file size (bytes) to read for context |
| `qdrant.enabled` | `"auto"` | `"auto"` \| `"always"` \| `"never"` |
| `qdrant.url` | `"http://localhost:6333"` | Qdrant server URL |

---

## Qdrant Semantic Search (Optional)

If [Qdrant](https://qdrant.tech) is running locally, the plugin automatically upgrades to semantic search for finding relevant files:

```bash
# Start Qdrant with Docker
docker run -p 6333:6333 qdrant/qdrant
```

The plugin auto-detects Qdrant on startup and gracefully falls back to keyword search if it's not available.

---

## Project Structure

```
opencode-promptimize/
├── src/
│   ├── index.ts                  # Plugin entry (chat.message hook)
│   ├── types.ts                  # Config schema + shared types
│   ├── cache.ts                  # Per-session caching + heuristics
│   ├── analyzer/
│   │   ├── file-tree.ts          # Fast file-tree scan
│   │   ├── key-files.ts          # package.json, README, etc.
│   │   ├── relevance.ts          # Keyword-based file relevance
│   │   └── qdrant.ts             # Optional Qdrant semantic search
│   └── prompter/
│       ├── context-builder.ts    # Assembles LLM-friendly context
│       └── suggest.ts            # Generates refined prompts via LLM
├── src/index.test.ts             # Unit tests
├── opencode.json                 # Example config
├── opencode-promptimize.json     # Example plugin config
└── package.json
```

---

## Development

```bash
# Install dependencies
bun install

# Build
bun run build

# Watch mode
bun run dev

# Run tests
bun test

# Type check
bun run typecheck
```

### Local testing

```bash
# Build the plugin
bun run build

# Link locally
bun link

# In your project
bun link opencode-promptimize
```

Add to your project's `opencode.json`:
```json
{
  "plugin": ["opencode-promptimize"]
}
```

---

## How it works

```
User types initial prompt
         │
         ▼
chat.message hook fires
         │
         ▼
Should we enhance? ──No──▶ Pass through unchanged
         │
        Yes
         │
         ▼
 Codebase already cached?
    ├── Yes ──▶ Load cached context
    └── No  ──▶ Scan file-tree + read key files
                    │
                    ▼
              Qdrant available?
              ├── Yes ──▶ Semantic search for relevant files
              └── No  ──▶ Keyword search for relevant files
                              │
                              ▼
                    Build context snapshot
                              │
                              ▼
                    Call LLM: generate N refined prompts
                              │
                              ▼
                    Inject suggestions + original request
```

---

## Contributing

PRs welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md).

### Phase 2 Roadmap

- [ ] Full Qdrant indexing with fastembed embeddings
- [ ] Persistent index across sessions (keyed by project hash)
- [ ] Ollama embedding model support
- [ ] Interactive suggestion picker (if opencode exposes the hook)
- [ ] Per-language prompt templates

---

## License

MIT © [Your Name]
