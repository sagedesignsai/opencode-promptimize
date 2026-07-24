import * as fs from "node:fs";
import * as path from "node:path";
import type { KeyFileSummary } from "../types";

// ---------------------------------------------------------------------------
// Key-file readers
// ---------------------------------------------------------------------------

interface PackageJson {
  name?: string;
  description?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  keywords?: string[];
}

interface CargoToml {
  package?: {
    name?: string;
    description?: string;
    edition?: string;
  };
  dependencies?: Record<string, unknown>;
}

interface PyProjectToml {
  project?: {
    name?: string;
    description?: string;
    dependencies?: string[];
  };
  tool?: {
    poetry?: {
      name?: string;
      description?: string;
      dependencies?: Record<string, unknown>;
    };
  };
}

/** 
 * Reads and summarises key project files to extract:
 * - Project name & description
 * - Tech stack
 * - Key dependencies
 * - Scripts
 */
export async function readKeyFiles(
  projectRoot: string,
  maxFileSize: number,
  maxContextChars: number
): Promise<KeyFileSummary> {
  const summary: KeyFileSummary = {
    techStack: [],
    dependencies: [],
    devDependencies: [],
    scripts: {},
    rawExcerpts: {},
  };

  let totalChars = 0;

  // --- package.json (Node/Bun/Deno) ---
  const pkgPath = path.join(projectRoot, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const raw = fs.readFileSync(pkgPath, "utf-8");
      if (raw.length <= maxFileSize) {
        const pkg: PackageJson = JSON.parse(raw);
        if (pkg.name) summary.projectName = pkg.name;
        if (pkg.description) summary.projectDescription = pkg.description;
        if (pkg.scripts) summary.scripts = pkg.scripts;

        // Flatten deps
        const allDeps = [
          ...Object.keys(pkg.dependencies ?? {}),
          ...Object.keys(pkg.peerDependencies ?? {}),
        ];
        summary.dependencies = allDeps.slice(0, 30);
        summary.devDependencies = Object.keys(pkg.devDependencies ?? {}).slice(0, 20);

        // Tech stack inference
        summary.techStack.push(...inferStackFromPackageJson(pkg));

        // Add concise excerpt
        const excerpt = JSON.stringify(
          {
            name: pkg.name,
            description: pkg.description,
            scripts: Object.keys(pkg.scripts ?? {}),
            dependencies: allDeps.slice(0, 15),
          },
          null,
          2
        );
        if (totalChars + excerpt.length < maxContextChars) {
          summary.rawExcerpts["package.json"] = excerpt;
          totalChars += excerpt.length;
        }
      }
    } catch { /* ignore */ }
  }

  // --- Cargo.toml (Rust) ---
  const cargoPath = path.join(projectRoot, "Cargo.toml");
  if (fs.existsSync(cargoPath)) {
    try {
      const raw = fs.readFileSync(cargoPath, "utf-8");
      if (raw.length <= maxFileSize) {
        const parsed = parseTomlBasic(raw);
        const name = parsed?.package?.name;
        const desc = parsed?.package?.description;
        if (name && !summary.projectName) summary.projectName = name;
        if (desc && !summary.projectDescription) summary.projectDescription = desc;
        summary.techStack.push("Rust");
        if (totalChars + raw.length < maxContextChars) {
          summary.rawExcerpts["Cargo.toml"] = raw.slice(0, 1500);
          totalChars += Math.min(raw.length, 1500);
        }
      }
    } catch { /* ignore */ }
  }

  // --- go.mod (Go) ---
  const goModPath = path.join(projectRoot, "go.mod");
  if (fs.existsSync(goModPath)) {
    try {
      const raw = fs.readFileSync(goModPath, "utf-8");
      if (raw.length <= maxFileSize) {
        summary.techStack.push("Go");
        const moduleLine = raw.split("\n").find(l => l.startsWith("module "));
        if (moduleLine && !summary.projectName) {
          summary.projectName = moduleLine.replace("module ", "").trim();
        }
        if (totalChars + raw.length < maxContextChars) {
          summary.rawExcerpts["go.mod"] = raw.slice(0, 1000);
          totalChars += Math.min(raw.length, 1000);
        }
      }
    } catch { /* ignore */ }
  }

  // --- pyproject.toml (Python) ---
  const pyprojectPath = path.join(projectRoot, "pyproject.toml");
  if (fs.existsSync(pyprojectPath)) {
    try {
      const raw = fs.readFileSync(pyprojectPath, "utf-8");
      if (raw.length <= maxFileSize) {
        summary.techStack.push("Python");
        if (totalChars + raw.length < maxContextChars) {
          summary.rawExcerpts["pyproject.toml"] = raw.slice(0, 1500);
          totalChars += Math.min(raw.length, 1500);
        }
      }
    } catch { /* ignore */ }
  }

  // --- requirements.txt (Python fallback) ---
  const requirementsPath = path.join(projectRoot, "requirements.txt");
  if (fs.existsSync(requirementsPath) && !summary.techStack.includes("Python")) {
    summary.techStack.push("Python");
    try {
      const raw = fs.readFileSync(requirementsPath, "utf-8");
      const deps = raw
        .split("\n")
        .map(l => l.split("==")[0]?.split(">=")[0]?.trim())
        .filter(Boolean)
        .slice(0, 20);
      summary.dependencies.push(...(deps as string[]));
    } catch { /* ignore */ }
  }

  // --- README.md ---
  for (const readmeName of ["README.md", "README.mdx", "readme.md", "Readme.md"]) {
    const readmePath = path.join(projectRoot, readmeName);
    if (fs.existsSync(readmePath)) {
      try {
        const raw = fs.readFileSync(readmePath, "utf-8");
        // Take first 2000 chars
        const excerpt = raw.slice(0, 2000);
        if (totalChars + excerpt.length < maxContextChars) {
          summary.rawExcerpts["README.md"] = excerpt;
          totalChars += excerpt.length;

          // Try to extract project name from first heading
          const h1Match = raw.match(/^#\s+(.+)/m);
          if (h1Match?.[1] && !summary.projectName) {
            summary.projectName = h1Match[1].trim();
          }
        }
        break;
      } catch { /* ignore */ }
    }
  }

  // --- ARCHITECTURE.md ---
  const archPath = path.join(projectRoot, "ARCHITECTURE.md");
  if (fs.existsSync(archPath)) {
    try {
      const raw = fs.readFileSync(archPath, "utf-8");
      const excerpt = raw.slice(0, 1500);
      if (totalChars + excerpt.length < maxContextChars) {
        summary.rawExcerpts["ARCHITECTURE.md"] = excerpt;
        totalChars += excerpt.length;
      }
    } catch { /* ignore */ }
  }

  return summary;
}

// ---------------------------------------------------------------------------
// Tech stack inference from package.json
// ---------------------------------------------------------------------------

function inferStackFromPackageJson(pkg: PackageJson): string[] {
  const stack: string[] = [];
  const allDeps = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
    ...pkg.peerDependencies,
  };
  const deps = Object.keys(allDeps);

  const checks: [string | string[], string][] = [
    [["react", "react-dom"], "React"],
    [["vue", "@vue/core"], "Vue"],
    [["svelte"], "Svelte"],
    [["@angular/core"], "Angular"],
    [["solid-js"], "SolidJS"],
    [["next"], "Next.js"],
    [["nuxt"], "Nuxt"],
    [["@remix-run/react"], "Remix"],
    [["astro"], "Astro"],
    [["express"], "Express"],
    [["fastify"], "Fastify"],
    [["hono"], "Hono"],
    [["@nestjs/core"], "NestJS"],
    [["koa"], "Koa"],
    [["prisma", "@prisma/client"], "Prisma"],
    [["drizzle-orm"], "Drizzle ORM"],
    [["typeorm"], "TypeORM"],
    [["mongoose"], "Mongoose"],
    [["trpc", "@trpc/server"], "tRPC"],
    [["graphql"], "GraphQL"],
    [["@apollo/server", "apollo-server"], "Apollo"],
    [["tailwindcss"], "Tailwind CSS"],
    [["vite"], "Vite"],
    [["webpack"], "Webpack"],
    [["turborepo", "turbo"], "Turborepo"],
    [["jest", "@jest/core"], "Jest"],
    [["vitest"], "Vitest"],
    [["bun:test"], "Bun Test"],
    [["playwright", "@playwright/test"], "Playwright"],
    [["zod"], "Zod"],
    [["openai"], "OpenAI SDK"],
    [["anthropic"], "Anthropic SDK"],
    [["langchain"], "LangChain"],
    [["@opencode-ai/plugin"], "OpenCode Plugin"],
    [["qdrant-js", "@qdrant/js-client-rest"], "Qdrant"],
    [["electron"], "Electron"],
    [["tauri"], "Tauri"],
  ];

  for (const [pkgs, name] of checks) {
    const pkgList = Array.isArray(pkgs) ? pkgs : [pkgs];
    if (pkgList.some(p => deps.includes(p))) {
      stack.push(name);
    }
  }

  // TypeScript vs JavaScript
  if (deps.includes("typescript") || fs.existsSync("tsconfig.json")) {
    stack.unshift("TypeScript");
  } else {
    stack.unshift("JavaScript");
  }

  return [...new Set(stack)]; // dedupe
}

// ---------------------------------------------------------------------------
// Minimal TOML parser (just enough for Cargo.toml sections)
// ---------------------------------------------------------------------------

function parseTomlBasic(toml: string): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};
  let currentSection = "_root";

  for (const rawLine of toml.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1] ?? "_root";
      if (!result[currentSection]) result[currentSection] = {};
      continue;
    }

    const kvMatch = line.match(/^(\w+)\s*=\s*"?([^"]+)"?/);
    if (kvMatch) {
      if (!result[currentSection]) result[currentSection] = {};
      result[currentSection]![kvMatch[1]!] = kvMatch[2]!.trim();
    }
  }

  return result;
}
