import type { Part } from "@opencode-ai/sdk";

/**
 * Extract user text content from a parts array (SDK-style).
 * Returns the concatenated text of all TextPart entries, joined by newlines.
 */
export function extractTextFromParts(parts: Part[]): string {
  return parts
    .filter((p): p is Part & { type: "text"; text: string } => p.type === "text" && typeof (p as any).text === "string")
    .map((p) => (p as { text: string }).text)
    .join("\n");
}

/**
 * Inject enriched text into a parts array (SDK-style).
 * Always unshifts a new synthetic TextPart, preserving the original user text.
 */
export function injectIntoParts(parts: Part[], enrichedText: string): void {
  const ref = parts[0] ?? { id: "", sessionID: "", messageID: "" };
  parts.unshift({
    id: `promptimize-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    sessionID: ref.sessionID,
    messageID: ref.messageID,
    type: "text",
    text: enrichedText,
    synthetic: true,
  } as Part);
}
