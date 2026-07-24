# opencode-promptimize

![opencode-promptimize Cover Banner](assets/cover.png)

<p align="center">
  <img src="assets/logo.png" alt="opencode-promptimize logo" width="160" />
</p>

> An [opencode](https://opencode.ai) plugin that understands your codebase and transforms vague prompts into highly focused, agent-engineered instructions — entirely without LLM calls.

[![npm](https://img.shields.io/npm/v/opencode-promptimize)](https://www.npmjs.com/package/opencode-promptimize)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![opencode plugin](https://img.shields.io/badge/opencode-plugin-blue)](https://opencode.ai/docs/plugins)

## What it does

When you type a vague prompt like `"add auth"`, this plugin:

1. **Scans your codebase** — file structure, languages, dependencies, README, and key config files
2. **Finds relevant files** — keyword search (+ optional Qdrant semantic search), respecting `.gitignore`
3. **Generates 1–3 refined prompts** using a template-based suggestion engine that weaves in your actual file paths, tech stack, and project conventions — no external LLM call needed
4. **Injects the suggestions** before your original request, giving the agent precise, actionable instructions

**Before:**
> *"add authentication"*

**After (injected context):**
> **Option 1: Context-enriched original prompt**
> In my-app (TypeScript, Express, React): add authentication. Follow existing patterns in the codebase. Key files: src/auth/login.ts, src/users.ts. Ensure changes are consistent with the project structure and conventions.
>
> **Option 2: Targeted add authentication**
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

## Features

- **Template-Based Suggestion Engine** — Generates codebase-aware prompts using 3 strategies (context-enriched, targeted, architecture-first) with zero LLM calls. [Details](docs/features.md#template-based-suggestion-engine)
- **Agent-Aware Tailoring** — Adapts suggestion count and focus mode per agent (implementation, review, architecture, exploration). [Details](docs/features.md#agent-aware-tailoring)
- **Interactive Picker** — Compact selection mode via the `promptimize.pick` tool instead of injecting all suggestions inline. [Details](docs/features.md#interactive-picker)
- **Custom Tools** — `promptimize` (full codebase scan) and `promptimize.pick` (select a suggestion by number). [Details](docs/features.md#custom-tools)
- **Toast Notifications** — Non-blocking TUI feedback after suggestions are injected.
- **Shell Environment Injection** — Injects `PROMPTIMIZE_PROJECT_ROOT` and `PROMPTIMIZE_SESSION_ID` into agent shell commands.
- **Session Compacting** — Preserves project context after session compaction.
- **Dual-Layer Caching** — In-memory session cache (10-min TTL) + disk project cache (1-hour TTL).
- **Heuristic Gating** — Skips enhancement for specific prompts, questions, follow-ups, and non-first messages.

---

## Configuration

Create `.opencode/promptimize.json` in your project root:

```json
{
  "suggestions": 3,
  "scanDepth": 5,
  "maxContextChars": 8000,
  "firstMessageOnly": true,
  "skipIfAlreadySpecific": true,
  "interactivePicker": false,
  "qdrant": { "enabled": "auto", "url": "http://localhost:6333" }
}
```

All options are optional with sensible defaults. See the **[full configuration reference](docs/configuration.md)** for every option, agent profiles, and focus modes.

---

## Qdrant Semantic Search (Optional)

If [Qdrant](https://qdrant.tech) is running locally, the plugin uses semantic search for finding relevant files. It auto-detects Qdrant on startup and falls back to keyword search if unavailable.

```bash
docker run -p 6333:6333 qdrant/qdrant
```

See the **[architecture docs](docs/architecture.md#qdrant-integration)** for details.

---

## Development

```bash
bun install        # Install dependencies
bun run build      # Build
bun run dev        # Watch mode
bun test           # Run tests
bun run typecheck  # Type check
```

See **[Contributing Guide](docs/contributing.md)** for local testing, project structure, and roadmap.

---

## How it works

```
User types prompt → chat.message hook → heuristic gating → cache check
→ file-tree scan + key-files read → find relevant files
→ generate suggestions (template-based, no LLM) → inject into prompt
→ LLM sees enriched, codebase-aware context
```

Full flow diagram in the **[Architecture Docs](docs/architecture.md)**.

---

## License

MIT
