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
  it("produces a non-empty context string", async () => {
    const { buildContextString } = await import("../src/prompter/context-builder.ts");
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

    const result = buildContextString(mockCtx);
    expect(result).toContain("my-project");
    expect(result).toContain("TypeScript");
    expect(result).toContain("React");
    expect(result).toContain("src/auth/index.ts");
    expect(result.length).toBeGreaterThan(100);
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
