# Contributing

PRs welcome! Here's everything you need to get started.

## Development Commands

```bash
# Install dependencies
bun install

# Build
bun run build

# Watch mode (rebuilds on file changes)
bun run dev

# Run tests
bun test

# Type check
bun run typecheck
```

## Local Testing

```bash
# Build the plugin
bun run build

# Link locally
bun link

# In your test project
bun link opencode-promptimize
```

Add to your project's `opencode.json`:
```json
{
  "plugin": ["opencode-promptimize"]
}
```

## Project Structure

```
src/
├── index.ts                  # Plugin entry — all SDK hooks
├── types.ts                  # Zod config schema, shared types, loadConfig()
├── cache.ts                  # Dual-layer caching + heuristic gating
├── analyzer/
│   ├── file-tree.ts          # Recursive depth-limited scan with .gitignore
│   ├── key-files.ts          # Reads manifests, README, etc.
│   ├── relevance.ts          # Keyword-based file relevance search
│   └── qdrant.ts             # Optional Qdrant semantic search (dynamic import)
├── prompter/
│   ├── context-builder.ts    # Assembles CodebaseContext into formatted text
│   └── suggest.ts            # Template-based suggestion engine (no LLM calls)
└── assets/
    └── images/               # Static brand assets
```

---

## Roadmap

### v0.1.0 (current)

- File-tree scanner with .gitignore support
- Key-file reader (package.json, Cargo.toml, go.mod, pyproject.toml, README, etc.)
- Keyword-based file relevance search
- Optional Qdrant semantic search (auto-detect, stub queries)
- Template-based suggestion engine
- Dual-layer caching (session + project disk)
- Heuristic gating (specificity, first-message, length, question detection)
- `promptimize` and `promptimize.pick` custom tools
- Agent-aware tailoring with focus modes
- Interactive picker mode
- TUI toast notifications
- Shell environment injection
- Session compacting hook
- Conversation history awareness

### v0.2.0 (deferred)

- Full Qdrant indexing with fastembed embeddings
- Persistent index across sessions (keyed by project hash)
- Ollama embedding model support
- Per-language prompt templates
- Richer heuristics (e.g. detect "help me" / "I need" patterns)
- Configurable suggestion templates (user-defined)
