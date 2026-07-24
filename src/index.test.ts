import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";

// ---------------------------------------------------------------------------
// File tree scanner tests
// ---------------------------------------------------------------------------

describe("file-tree scanner", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptimize-test-"));
    // Create a minimal fake project
    fs.mkdirSync(path.join(tmpDir, "src"));
    fs.mkdirSync(path.join(tmpDir, "tests"));
    fs.writeFileSync(path.join(tmpDir, "src", "index.ts"), "export const foo = 1;");
    fs.writeFileSync(path.join(tmpDir, "src", "utils.ts"), "export const bar = 2;");
    fs.writeFileSync(path.join(tmpDir, "tests", "index.test.ts"), "test('ok', () => {})");
    fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({
      name: "test-project",
      description: "A test project",
      dependencies: { "zod": "^3.0.0", "react": "^18.0.0" },
      devDependencies: { "typescript": "^5.0.0" },
      scripts: { "build": "tsc", "test": "bun test" },
    }));
    fs.writeFileSync(path.join(tmpDir, "README.md"), "# test-project\nA test project.");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("detects TypeScript files", async () => {
    const { scanFileTree } = await import("../src/analyzer/file-tree.ts");
    const result = await scanFileTree({ projectRoot: tmpDir, maxDepth: 5 });
    expect(result.totalFiles).toBeGreaterThanOrEqual(3);
    expect(result.languageStats.some(l => l.language === "TypeScript")).toBe(true);
  });

  it("detects src and test directories", async () => {
    const { scanFileTree } = await import("../src/analyzer/file-tree.ts");
    const result = await scanFileTree({ projectRoot: tmpDir, maxDepth: 5 });
    expect(result.hasSrcDir).toBe(true);
    expect(result.hasTestDir).toBe(true);
  });

  it("identifies package.json as a config file", async () => {
    const { scanFileTree } = await import("../src/analyzer/file-tree.ts");
    const result = await scanFileTree({ projectRoot: tmpDir, maxDepth: 5 });
    expect(result.configFiles).toContain("package.json");
  });
});

// ---------------------------------------------------------------------------
// Key-file reader tests
// ---------------------------------------------------------------------------

describe("key-files reader", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptimize-keyfiles-"));
    fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({
      name: "my-app",
      description: "A cool app",
      dependencies: { "express": "^4.0.0", "zod": "^3.0.0" },
      devDependencies: { "typescript": "^5.0.0", "jest": "^29.0.0" },
      scripts: { "start": "node dist/index.js", "dev": "ts-node src/index.ts" },
    }));
    fs.writeFileSync(path.join(tmpDir, "README.md"), "# my-app\nBuilt with Express and TypeScript.");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reads project name and description from package.json", async () => {
    const { readKeyFiles } = await import("../src/analyzer/key-files.ts");
    const result = await readKeyFiles(tmpDir, 50000, 8000);
    expect(result.projectName).toBe("my-app");
    expect(result.projectDescription).toBe("A cool app");
  });

  it("detects Express in tech stack", async () => {
    const { readKeyFiles } = await import("../src/analyzer/key-files.ts");
    const result = await readKeyFiles(tmpDir, 50000, 8000);
    expect(result.techStack).toContain("Express");
    expect(result.techStack).toContain("TypeScript");
  });

  it("reads scripts", async () => {
    const { readKeyFiles } = await import("../src/analyzer/key-files.ts");
    const result = await readKeyFiles(tmpDir, 50000, 8000);
    expect(result.scripts["start"]).toBe("node dist/index.js");
  });

  it("includes README excerpt", async () => {
    const { readKeyFiles } = await import("../src/analyzer/key-files.ts");
    const result = await readKeyFiles(tmpDir, 50000, 8000);
    expect(result.rawExcerpts["README.md"]).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Context builder tests
// ---------------------------------------------------------------------------

describe("context-builder", () => {
  it("produces a summary string", async () => {
    const { summarizeContext } = await import("../src/prompter/context-builder.ts");
    const mockCtx = {
      projectRoot: "/tmp/test",
      indexedAt: Date.now(),
      filetree: {
        rootDir: "/tmp/test",
        totalFiles: 42,
        totalDirs: 8,
        topDirs: ["src", "tests", "config"],
        languageStats: [
          { language: "TypeScript", extension: "ts", count: 30 },
          { language: "JavaScript", extension: "js", count: 5 },
        ],
        hasSrcDir: true,
        hasTestDir: true,
        configFiles: ["package.json", "tsconfig.json"],
      },
      keyFiles: {
        projectName: "my-project",
        projectDescription: "A TypeScript project",
        techStack: ["TypeScript", "React", "Express"],
        dependencies: ["react", "express", "zod"],
        devDependencies: ["typescript", "jest"],
        scripts: { build: "tsc", test: "jest" },
        rawExcerpts: {},
      },
      relevantFiles: [
        { path: "src/auth/index.ts", reason: "Path contains 'auth'", snippet: "export function login() {}" },
      ],
    };

    const result = summarizeContext(mockCtx);
    expect(result).toContain("my-project");
    expect(result).toContain("TypeScript");
    expect(result).toContain("42 files");
    expect(result).toContain("1 relevant");
  });
});

// ---------------------------------------------------------------------------
// Cache tests
// ---------------------------------------------------------------------------

describe("cache", () => {
  it("returns null for non-existent session", async () => {
    const { getCachedContext } = await import("../src/cache.ts");
    expect(getCachedContext("non-existent-session")).toBeNull();
  });

  it("stores and retrieves context", async () => {
    const { getCachedContext, setCachedContext } = await import("../src/cache.ts");
    const mockCtx = {
      projectRoot: "/tmp/test",
      indexedAt: Date.now(),
      filetree: {} as never,
      keyFiles: {} as never,
      relevantFiles: [],
    };
    setCachedContext("test-session-123", mockCtx);
    const retrieved = getCachedContext("test-session-123");
    expect(retrieved).not.toBeNull();
    expect(retrieved?.projectRoot).toBe("/tmp/test");
  });
});

// ---------------------------------------------------------------------------
// LLM suggestion engine tests
// ---------------------------------------------------------------------------

describe("LLM suggestion engine", () => {
  describe("parseSuggestionsJSON", () => {
    it("parses valid JSON array", async () => {
      const { parseSuggestionsJSON } = await import("../src/prompter/llm-suggest.ts");
      const input = JSON.stringify([
        { title: "Fix auth", prompt: "Fix the login flow in src/auth/login.ts", rationale: "Auth is broken" },
        { title: "Add tests", prompt: "Add integration tests for auth", rationale: "No tests exist" },
      ]);
      const result = parseSuggestionsJSON(input, 3);
      expect(result).not.toBeNull();
      expect(result!.length).toBe(2);
      expect(result![0].title).toBe("Fix auth");
      expect(result![1].prompt).toBe("Add integration tests for auth");
    });

    it("extracts JSON from markdown fences", async () => {
      const { parseSuggestionsJSON } = await import("../src/prompter/llm-suggest.ts");
      const input = 'Here are suggestions:\n```json\n[{"title": "Test", "prompt": "Do test", "rationale": "Reason"}]\n```';
      const result = parseSuggestionsJSON(input, 3);
      expect(result).not.toBeNull();
      expect(result!.length).toBe(1);
      expect(result![0].title).toBe("Test");
    });

    it("returns null for invalid input", async () => {
      const { parseSuggestionsJSON } = await import("../src/prompter/llm-suggest.ts");
      expect(parseSuggestionsJSON("not json at all", 3)).toBeNull();
    });

    it("returns null for objects missing required fields", async () => {
      const { parseSuggestionsJSON } = await import("../src/prompter/llm-suggest.ts");
      const input = JSON.stringify([{ title: "Missing prompt field" }]);
      expect(parseSuggestionsJSON(input, 1)).toBeNull();
    });

    it("truncates to expected count", async () => {
      const { parseSuggestionsJSON } = await import("../src/prompter/llm-suggest.ts");
      const input = JSON.stringify([
        { title: "A", prompt: "pa", rationale: "ra" },
        { title: "B", prompt: "pb", rationale: "rb" },
        { title: "C", prompt: "pc", rationale: "rc" },
      ]);
      const result = parseSuggestionsJSON(input, 2);
      expect(result!.length).toBe(2);
    });
  });

  describe("generateSuggestions fallback", () => {
    const mockCtx = {
      projectRoot: "/tmp/test",
      indexedAt: Date.now(),
      filetree: {
        rootDir: "/tmp/test",
        totalFiles: 42,
        totalDirs: 8,
        topDirs: ["src", "tests"],
        languageStats: [{ language: "TypeScript", extension: "ts", count: 30 }],
        hasSrcDir: true,
        hasTestDir: true,
        configFiles: ["package.json"],
      },
      keyFiles: {
        projectName: "test-project",
        projectDescription: "A test",
        techStack: ["TypeScript", "React"],
        dependencies: ["react"],
        devDependencies: ["typescript"],
        scripts: { build: "tsc" },
        rawExcerpts: {},
      },
      relevantFiles: [
        { path: "src/auth/login.ts", reason: "Path contains 'auth'" },
      ],
    };

    const defaultConfig = {
      suggestions: 3,
      scanDepth: 5,
      maxFileSize: 50000,
      maxContextChars: 8000,
      firstMessageOnly: true,
      qdrant: { enabled: "never" as const, url: "http://localhost:6333", collectionPrefix: "test" },
      skipIfAlreadySpecific: true,
      suggestionModel: undefined,
      agentProfiles: {},
      defaultMaxSuggestions: 3,
      interactivePicker: false,
      llmSuggestions: false,
      llmTimeout: 2000,
    };

    it("uses templates when llmSuggestions is false", async () => {
      const { generateSuggestions } = await import("../src/prompter/suggest.ts");
      const result = await generateSuggestions(
        "fix the auth bug",
        mockCtx,
        3,
        [],
        { ...defaultConfig, llmSuggestions: false },
        null as any,
        "test-session"
      );
      expect(result.suggestions.length).toBeGreaterThan(0);
      expect(result.suggestions.length).toBeLessThanOrEqual(3);
      expect(result.suggestions[0].prompt).toContain("test-project");
    });

    it("respects agent profile maxSuggestions", async () => {
      const { generateSuggestions } = await import("../src/prompter/suggest.ts");
      const result = await generateSuggestions(
        "fix the auth",
        mockCtx,
        3,
        [],
        { ...defaultConfig, llmSuggestions: false },
        null as any,
        "test-session",
        { maxSuggestions: 1 }
      );
      expect(result.suggestions.length).toBe(1);
    });

    it("includes relevant file paths in suggestions", async () => {
      const { generateSuggestions } = await import("../src/prompter/suggest.ts");
      const result = await generateSuggestions(
        "fix auth",
        mockCtx,
        3,
        [],
        { ...defaultConfig, llmSuggestions: false },
        null as any,
        "test-session"
      );
      // At least one suggestion should mention the relevant file
      const hasRelevantFile = result.suggestions.some(s =>
        s.prompt.includes("src/auth/login.ts")
      );
      expect(hasRelevantFile).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// Relevance search tests  
// ---------------------------------------------------------------------------

describe("relevance search", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "promptimize-rel-"));
    fs.mkdirSync(path.join(tmpDir, "src"));
    fs.mkdirSync(path.join(tmpDir, "src", "auth"));
    fs.writeFileSync(
      path.join(tmpDir, "src", "auth", "login.ts"),
      `export function login(email: string, password: string) { return true; }`
    );
    fs.writeFileSync(
      path.join(tmpDir, "src", "users.ts"),
      `export interface User { id: string; email: string; }`
    );
    fs.writeFileSync(
      path.join(tmpDir, "src", "products.ts"),
      `export interface Product { id: string; name: string; price: number; }`
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("finds auth-related files for auth prompt", async () => {
    const { findRelevantFiles } = await import("../src/analyzer/relevance.ts");
    const results = await findRelevantFiles(tmpDir, "add authentication with JWT tokens");
    const paths = results.map(r => r.path);
    expect(paths.some(p => p.includes("auth") || p.includes("login"))).toBe(true);
  });

  it("finds user-related files for user prompt", async () => {
    const { findRelevantFiles } = await import("../src/analyzer/relevance.ts");
    const results = await findRelevantFiles(tmpDir, "update the user profile endpoint");
    const paths = results.map(r => r.path);
    expect(paths.some(p => p.includes("user"))).toBe(true);
  });
});
