# Configuration

opencode-promptimize reads its configuration from one of these locations (checked in order):

1. `.opencode/promptimize.json` in your project root (recommended)
2. `opencode-promptimize.json` in your project root

All options are optional — sensible defaults are provided for every field.

## Full Config Example

```json
{
  "suggestions": 3,
  "scanDepth": 5,
  "maxFileSize": 50000,
  "maxContextChars": 8000,
  "firstMessageOnly": true,
  "skipIfAlreadySpecific": true,
  "suggestionModel": undefined,
  "interactivePicker": false,
  "agentProfiles": {},
  "defaultMaxSuggestions": 3,
  "qdrant": {
    "enabled": "auto",
    "url": "http://localhost:6333",
    "collectionPrefix": "opencode-promptimize"
  }
}
```

## Options Reference

| Option | Type | Default | Description |
|---|---|---|---|
| `suggestions` | `number` | `3` | Number of refined prompts to generate (1–10) |
| `scanDepth` | `number` | `5` | Max directory depth for file-tree scan (1–10) |
| `maxFileSize` | `number` | `50000` | Max size (bytes) of a single file to read for context |
| `maxContextChars` | `number` | `8000` | Max total chars of key-file content to include in context |
| `firstMessageOnly` | `boolean` | `true` | Only enhance the first message per session |
| `skipIfAlreadySpecific` | `boolean` | `true` | Skip if prompt already contains file paths, code blocks, or function/class names |
| `suggestionModel` | `string \| undefined` | `undefined` | Model for suggestion generation (e.g. `"anthropic/claude-haiku-3"`). Falls back to current model if not set |
| `interactivePicker` | `boolean` | `false` | Inject a compact selection prompt instead of all suggestions; enables the `promptimize.pick` tool |
| `agentProfiles` | `object` | `{}` | Per-agent config (see Agent Profiles below) |
| `defaultMaxSuggestions` | `number` | `3` | Fallback `maxSuggestions` when no agent profile matches |
| `qdrant.enabled` | `string` | `"auto"` | `"auto"` (detect on startup) \| `"always"` (require Qdrant) \| `"never"` (disable) |
| `qdrant.url` | `string` | `"http://localhost:6333"` | Qdrant server URL |
| `qdrant.collectionPrefix` | `string` | `"opencode-promptimize"` | Prefix for Qdrant collection names (deterministic per project) |

## Agent Profiles

`agentProfiles` lets you tailor suggestions based on the active agent in your opencode session. Each profile specifies how many suggestions to generate and what focus mode to use.

```json
{
  "agentProfiles": {
    "coder": { "maxSuggestions": 2, "focus": "implementation" },
    "reviewer": { "maxSuggestions": 3, "focus": "review" },
    "architect": { "maxSuggestions": 1, "focus": "architecture" }
  }
}
```

### Profile Fields

| Field | Type | Description |
|---|---|---|
| `maxSuggestions` | `number` | Override `defaultMaxSuggestions` for this agent |
| `focus` | `string` | Focus mode — controls the framing hint prepended to each suggestion |

### Focus Modes

Each focus mode prepends a framing hint to every suggestion, steering the LLM's attention:

- **`implementation`** — `[Focus: precise, step-by-step implementation]`
  Best for agents that write code directly. Emphasizes concrete, actionable steps.

- **`review`** — `[Focus: code quality, correctness, and edge cases]`
  Best for review agents. Emphasizes correctness and potential issues.

- **`architecture`** — `[Focus: system design, patterns, and scalability]`
  Best for agents planning structural changes. Emphasizes design patterns and trade-offs.

- **`exploration`** — `[Focus: understanding the broader codebase and trade-offs]`
  Best for agents exploring or onboarding. Emphasizes context gathering and comprehension.
