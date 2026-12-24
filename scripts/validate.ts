import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { loadUpstreamPin } from "./lib/config.ts";
import { parseMarkdownFrontmatter, type MarkdownDocMeta } from "./lib/frontmatter.ts";

export interface ValidationFinding {
  readonly severity: "error" | "warn";
  readonly rule:
    | "frontmatter-invalid"
    | "dmi-missing"
    | "cursor-bleed"
    | "local-path-leak"
    | "nested-backtick"
    | "double-escaped-quote"
    | "node-modules-present"
    | "size-limit"
    | "budget-limit"
    | "agy-validate";
  readonly file: string;
  readonly message: string;
}

export interface ValidationReport {
  readonly ok: boolean;
  readonly skillsCount: number;
  readonly agentsCount: number;
  readonly dmiCount: number;
  readonly requiredDmiCount: number;
  readonly rawDescChars: number;
  readonly budgetTokensEstimate: number;
  readonly findings: readonly ValidationFinding[];
}

const MAX_FILE_BYTES = 24_000;
const MAX_FILE_LINES = 800;
const MAX_BUDGET_TOKENS = 20_000;
const WRAPPER_CHARS_PER_ENTRY = 40;

const BLEED_ALLOWLIST_PREFIXES = [
  "docs/harness/claude-code.md",
  "docs/harness/antigravity.md",
  "experimental/benny/",
  "UPSTREAM.json",
  "scripts/validate.ts",
  "scripts/sync-upstream.ts",
  ".github/",
  "skills/poteto-mode/scripts/watch-pr/",
  "skills/poteto-mode/references/bugbot-triage.md",
];

const BLEED_PATTERNS: readonly { readonly name: string; readonly regex: RegExp }[] = [
  { name: ".cursor/ path", regex: /~\/\.cursor\/|\.cursor\// },
  { name: "cursor-plugin", regex: /\.cursor-plugin|cursor-plugin/ },
  { name: "Cursor Claude/Fable slug", regex: /\bclaude-(?:opus|fable|sonnet)-[0-9a-z-]+/ },
  { name: "generalPurpose", regex: /\bgeneralPurpose\b/ },
  { name: "subagent_type", regex: /\bsubagent_type\b/ },
  { name: "environment cloud/local", regex: /environment:\s*"(?:cloud|local)"/ },
  { name: "invalid prose model string", regex: /(?:pro|inherit|flash)\s*\(gemini-[^)]*effort=/ },
  { name: "alwaysApply frontmatter", regex: /`alwaysApply:\s*true`/ },
  { name: "cursor-team-kit dependency", regex: /\bcursor-team-kit\b/ },
];

const LOCAL_PATH_RE = /[Cc]:[\\/]Users[\\/]|AppData[\\/]Local/;
const TEXT_FILE_RE = /\.(?:md|sh|ts|json|yaml|yml)$/i;

function isAllowlisted(relPath: string): boolean {
  return BLEED_ALLOWLIST_PREFIXES.some((prefix) =>
    prefix.endsWith("/") ? relPath.startsWith(prefix) : relPath === prefix
  );
}

interface WalkResult {
  readonly files: string[];
  readonly nodeModuleDirs: string[];
}

function walkFiles(dir: string, out: WalkResult = { files: [], nodeModuleDirs: [] }): WalkResult {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") {
        out.nodeModuleDirs.push(full);
        continue;
      }
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.files.push(full);
    }
  }
  return out;
}

function checkSizeLimits(meta: MarkdownDocMeta, label: string, findings: ValidationFinding[]): void {
  if (meta.bytes > MAX_FILE_BYTES) {
    findings.push({
      severity: "error",
      rule: "size-limit",
      file: meta.relPath,
      message: `${label} exceeds ${MAX_FILE_BYTES} bytes (${meta.bytes} B)`,
    });
  }
  if (meta.lines > MAX_FILE_LINES) {
    findings.push({
      severity: "error",
      rule: "size-limit",
      file: meta.relPath,
      message: `${label} exceeds ${MAX_FILE_LINES} lines (${meta.lines} L)`,
    });
  }
}

function hasUnbalancedInlineBackticks(line: string): boolean {
  // Strip escaped backticks and fenced markers already handled by caller.
  const cleaned = line.replaceAll("\\`", "");
  let count = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    if (cleaned[i] === "`") count += 1;
  }
  return count % 2 !== 0;
}

function runAgyValidate(repoRoot: string): ValidationFinding | null {
  const which = Bun.which("agy");
  if (!which) {
    return {
      severity: "warn",
      rule: "agy-validate",
      file: "plugin.json",
      message: "agy CLI not found on PATH; skipped 'agy plugin validate . --strict'",
    };
  }
  const proc = Bun.spawnSync([which, "plugin", "validate", ".", "--strict", "--json"], {
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    const stdout = proc.stdout.toString("utf8").trim();
    const stderr = proc.stderr.toString("utf8").trim();
    return {
      severity: "error",
      rule: "agy-validate",
      file: "plugin.json",
      message: `agy plugin validate --strict failed (exit ${proc.exitCode}): ${stderr || stdout}`,
    };
  }
  return null;
}

export async function runValidationGate(
  repoRoot: string,
  opts: { skipAgy?: boolean } = {}
): Promise<ValidationReport> {
  const findings: ValidationFinding[] = [];
  const pin = loadUpstreamPin(repoRoot);
  const { files: allFiles, nodeModuleDirs } = walkFiles(repoRoot);

  // 1. Reject present node_modules/ directories without descending into them
  for (const nmDir of nodeModuleDirs) {
    const rel = relative(repoRoot, nmDir).replaceAll("\\", "/");
    findings.push({
      severity: "error",
      rule: "node-modules-present",
      file: rel,
      message: "node_modules directory must not be present in repo",
    });
  }

  // 2. Validate SKILL.md frontmatter, DMI preservation, size limits, and budget
  const skillsDir = join(repoRoot, "skills");
  const skillNamesSeen = new Map<string, boolean>();
  let rawDescChars = 0;
  let skillsCount = 0;
  let dmiCount = 0;

  if (existsSync(skillsDir)) {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sf = join(skillsDir, entry.name, "SKILL.md");
      if (!existsSync(sf)) continue;
      const rel = relative(repoRoot, sf).replaceAll("\\", "/");
      skillsCount += 1;

      try {
        const meta = parseMarkdownFrontmatter(sf, repoRoot);
        skillNamesSeen.set(entry.name, meta.disableModelInvocation);
        if (meta.disableModelInvocation) dmiCount += 1;
        rawDescChars += meta.name.length + meta.description.length;

        if (meta.description.includes('\\"')) {
          findings.push({
            severity: "error",
            rule: "double-escaped-quote",
            file: rel,
            message: "Literal escaped quote found in parsed YAML description",
          });
        }

        checkSizeLimits(meta, "SKILL.md", findings);
      } catch (err) {
        findings.push({
          severity: "error",
          rule: "frontmatter-invalid",
          file: rel,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  for (const requiredDmi of pin.preserveDisableModelInvocation) {
    if (skillNamesSeen.get(requiredDmi) !== true) {
      findings.push({
        severity: "error",
        rule: "dmi-missing",
        file: `skills/${requiredDmi}/SKILL.md`,
        message: `Expected disable-model-invocation: true to be preserved on '${requiredDmi}'`,
      });
    }
  }

  // 3. Validate agents/*.md frontmatter and size limits
  const agentsDir = join(repoRoot, "agents");
  let agentsCount = 0;
  if (existsSync(agentsDir)) {
    for (const entry of readdirSync(agentsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const af = join(agentsDir, entry.name);
      const rel = relative(repoRoot, af).replaceAll("\\", "/");
      agentsCount += 1;
      try {
        const meta = parseMarkdownFrontmatter(af, repoRoot);
        rawDescChars += meta.name.length + meta.description.length;
        checkSizeLimits(meta, "agent file", findings);
      } catch (err) {
        findings.push({
          severity: "error",
          rule: "frontmatter-invalid",
          file: rel,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const totalEntries = skillsCount + agentsCount;
  const budgetTokensEstimate = Math.ceil((rawDescChars + totalEntries * WRAPPER_CHARS_PER_ENTRY) / 4);
  if (budgetTokensEstimate > MAX_BUDGET_TOKENS) {
    findings.push({
      severity: "error",
      rule: "budget-limit",
      file: "skills/",
      message: `Estimated description footprint (${budgetTokensEstimate} tokens) exceeds ${MAX_BUDGET_TOKENS}`,
    });
  }

  // 4. Scan text files: unconditional local-path check + allowlisted bleed/backtick checks
  for (const abs of allFiles) {
    const rel = relative(repoRoot, abs).replaceAll("\\", "/");
    if (!TEXT_FILE_RE.test(rel)) continue;
    if (statSync(abs).size > 200_000) continue;

    const text = readFileSync(abs, "utf8");
    const lines = text.split(/\r?\n/);
    const skipBleed = isAllowlisted(rel);
    const checkBackticks = rel.endsWith(".md") && !skipBleed;
    let inFence = false;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];

      // Unconditional local OS path check (except this file's own regex literal)
      if (rel !== "scripts/validate.ts" && LOCAL_PATH_RE.test(line)) {
        findings.push({
          severity: "error",
          rule: "local-path-leak",
          file: `${rel}:${i + 1}`,
          message: `Found local OS path: ${line.trim().slice(0, 120)}`,
        });
      }

      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }

      if (!skipBleed) {
        for (const pat of BLEED_PATTERNS) {
          if (pat.regex.test(line)) {
            findings.push({
              severity: "error",
              rule: "cursor-bleed",
              file: `${rel}:${i + 1}`,
              message: `Found ${pat.name}: ${line.trim().slice(0, 120)}`,
            });
          }
        }
      }

      if (checkBackticks && !inFence && hasUnbalancedInlineBackticks(line)) {
        findings.push({
          severity: "error",
          rule: "nested-backtick",
          file: `${rel}:${i + 1}`,
          message: `Unbalanced inline backtick span: ${line.trim().slice(0, 120)}`,
        });
      }
    }
  }

  // 5. Run agy plugin validate --strict when CLI is available
  if (!opts.skipAgy) {
    const agyFinding = runAgyValidate(repoRoot);
    if (agyFinding) findings.push(agyFinding);
  }

  const hasErrors = findings.some((f) => f.severity === "error");
  return {
    ok: !hasErrors,
    skillsCount,
    agentsCount,
    dmiCount,
    requiredDmiCount: pin.preserveDisableModelInvocation.length,
    rawDescChars,
    budgetTokensEstimate,
    findings,
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const skipAgy = args.includes("--skip-agy");
  const report = await runValidationGate(process.cwd(), { skipAgy });

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[validate] skills=${report.skillsCount} agents=${report.agentsCount} dmi=${report.dmiCount}/${report.requiredDmiCount} estTokens=${report.budgetTokensEstimate}/${MAX_BUDGET_TOKENS}`
    );
    for (const f of report.findings) {
      console.log(`  [${f.severity.toUpperCase()}] ${f.rule} ${f.file}: ${f.message}`);
    }
    console.log(report.ok ? "[validate] PASS" : "[validate] FAIL");
  }
  process.exit(report.ok ? 0 : 1);
}
