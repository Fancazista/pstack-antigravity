import { readFileSync } from "node:fs";
import { relative } from "node:path";

export interface MarkdownDocMeta {
  readonly relPath: string;
  readonly name: string;
  readonly description: string;
  readonly disableModelInvocation: boolean;
  readonly bytes: number;
  readonly lines: number;
  readonly rawFrontmatter: Record<string, unknown>;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export function parseMarkdownFrontmatter(absPath: string, repoRoot: string): MarkdownDocMeta {
  const buf = readFileSync(absPath);
  const text = buf.toString("utf8");
  const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
  const match = FRONTMATTER_RE.exec(text);
  if (!match) {
    throw new Error(`Missing YAML frontmatter in ${relPath}`);
  }

  const parsed = Bun.YAML.parse(match[1]);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Frontmatter in ${relPath} must be a YAML mapping`);
  }
  const raw = parsed as Record<string, unknown>;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (!name) {
    throw new Error(`Missing string 'name' in frontmatter of ${relPath}`);
  }
  if (!description) {
    throw new Error(`Missing string 'description' in frontmatter of ${relPath}`);
  }

  return {
    relPath,
    name,
    description,
    disableModelInvocation: raw["disable-model-invocation"] === true,
    bytes: buf.byteLength,
    lines: text.split(/\r?\n/).length,
    rawFrontmatter: raw,
  };
}
