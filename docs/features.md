# Features

## Template-Based Suggestion Engine

The suggestion engine generates codebase-aware prompts **without making any external API calls**. It uses three template strategies, each producing a suggestion with a title, refined prompt, and rationale:

### 1. Context-Enriched

Enriches the original prompt with project name, tech stack, and relevant file paths. This is the most general strategy — it gives the LLM maximum context while preserving the user's original intent.

### 2. Targeted

Focuses on the most relevant files, constraining the agent to that specific scope. Useful when the prompt is already somewhat clear but needs file-level precision.

### 3. Architecture-First

Prompts the agent to review project structure before implementing. Lists files to modify and asks for a plan first. Ideal for larger or more ambiguous tasks.

---

## Agent-Aware Tailoring

When `agentProfiles` is configured, suggestions adapt to the active agent. Each profile can set a `maxSuggestions` count and a `focus` mode that prepends a framing hint to every suggestion.

```json
{
  "agentProfiles": {
    "coder": { "maxSuggestions": 2, "focus": "implementation" },
    "reviewer": { "maxSuggestions": 3, "focus": "review" },
    "architect": { "maxSuggestions": 1, "focus": "architecture" }
  }
}
```

See [Configuration — Agent Profiles](./configuration.md#agent-profiles) for all focus modes.

---

## Interactive Picker

When `interactivePicker: true` is set in config, the plugin injects a compact summary of suggestions and references the `promptimize.pick` tool instead of injecting all suggestion text inline. The agent (or user) can then call `promptimize.pick` with a choice number to select a specific suggestion.

This keeps the initial message shorter while still giving the user full control over which suggestion to use.

---

## Custom Tools

The plugin registers two tools the agent can call at any time:

### `promptimize`

Scans the project and returns a full codebase summary: directory structure, tech stack, dependencies, scripts, and key file excerpts. Useful for orienting the agent before making changes.

### `promptimize.pick`

Selects a specific prompt suggestion by number (1–N). Returns the selected suggestion's title, refined prompt, and rationale. Used in conjunction with the interactive picker mode.

---

## Toast Notifications

After injecting suggestions, the plugin shows a TUI toast notification (e.g. *"2 suggestion(s) injected"*) for 3 seconds. Toasts are non-critical and silently ignored if the TUI API is unavailable.

---

## Shell Environment Injection

The `shell.env` hook injects two environment variables into every shell command the agent runs:

- **`PROMPTIMIZE_PROJECT_ROOT`** — Absolute path to the project root
- **`PROMPTIMIZE_SESSION_ID`** — Current session ID

This allows scripts and tools run by the agent to be aware of the promptimize context.

---

## Session Compacting

The `experimental.session.compacting` hook preserves project context after session compaction. When the session is compacted, the plugin injects a project summary (from session or disk cache) into the compacted context so the agent retains awareness of the codebase even after history is truncated.

---

## Dual-Layer Caching

The plugin uses a two-tier caching strategy to minimize redundant work:

### Session Cache (In-Memory)

- **TTL:** 10 minutes
- Avoids re-scanning the codebase on every message within the same session
- Subsequent messages only re-run the relevance search with the new prompt

### Project Cache (Disk)

- **Location:** `.promptimize-cache.json` in the project root
- **TTL:** 1 hour
- Persists file-tree and key-file analysis across restarts
- Eliminates redundant filesystem scans between sessions

---

## Heuristic Gating

The plugin skips enhancement for messages that don't benefit from it:

- **Already-specific prompts** — Contains file paths, backtick code, function names, or class names
- **Non-first messages** — When `firstMessageOnly: true`, later messages pass through unchanged
- **Very short messages** — Less than 10 characters (likely follow-ups or confirmations)
- **Questions** — Prompts matching what/how/why/can-you patterns when `firstMessageOnly: true`

This ensures the plugin only fires when it adds genuine value, keeping the experience fast and unobtrusive.
