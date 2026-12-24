import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { loadUpstreamPin } from "./lib/config.ts";
import { parseMarkdownFrontmatter } from "./lib/frontmatter.ts";

export interface ValidationFinding {
  readonly severity: "error" | "warn";
  readonly rule:
    | "frontmatter-invalid"
    | "dmi-missing"
    | "cursor-bleed"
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
  { name: "local OS path", regex: /[Cc]:[\\/]Users[\\/]|AppData[\\/]Local/ },
];

const NESTED_BACKTICK_RE = /`[^`\n]*`[^`\n]+`[^`\n]*`/;

function isAllowlisted(relPath: string): boolean {
  return BLEED_ALLOWLIST_PREFIXES.some((prefix) =>
    prefix.endsWith("/") ? relPath.startsWith(prefix) : relPath === prefix
  );
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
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
  const allFiles = walkFiles(repoRoot);

  // 1. Reject committed/present node_modules/
  for (const abs of allFiles) {
    const rel = relative(repoRoot, abs).replaceAll("\\", "/");
    if (rel.startsWith("node_modules/") || rel.includes("/node_modules/")) {
      findings.push({
        severity: "error",
        rule: "node-modules-present",
        file: rel,
        message: "node_modules directory must not be present in repo",
      });
      break;
    }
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

        const rawText = readFileSync(sf, "utf8");
        const fmBlock = /^---\r?\n([\s\S]*?)\r?\n---/.exec(rawText)?.[1] ?? "";
        if (fmBlock.includes('\\"')) {
          // Allow single-escaped \" inside double-quoted YAML strings, reject \\\"
          if (fmBlock.includes('\\\\\\"') || fmBlock.includes('\\"\\"')) {
            findings.push({
              severity: "error",
              rule: "double-escaped-quote",
              file: rel,
              message: "Double-escaped quote sequence found in YAML frontmatter",
            });
          }
        }

        if (meta.bytes > MAX_FILE_BYTES) {
          findings.push({
            severity: "error",
            rule: "size-limit",
            file: rel,
            message: `SKILL.md exceeds ${MAX_FILE_BYTES} bytes (${meta.bytes} B)`,
          });
        }
        if (meta.lines > MAX_FILE_LINES) {
          findings.push({
            severity: "error",
            rule: "size-limit",
            file: rel,
            message: `SKILL.md exceeds ${MAX_FILE_LINES} lines (${meta.lines} L)`,
          });
        }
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
    const present = skillNamesSeen.get(requiredDmi);
    if (present !== true) {
      findings.push({
        severity: "error",
        rule: "dmi-missing",
        file: `skills/${requiredDmi}/SKILL.md`,
        message: `Expected disable-model-invocation: true to be preserved on '${requiredDmi}'`,
      });
    }
  }

  // 3. Validate agents/*.md frontmatter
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

  // 4. Scan markdown/shell files for leftover Cursor bleed & broken inline code spans
  for (const abs of allFiles) {
    const rel = relative(repoRoot, abs).replaceAll("\\", "/");
    if (rel.includes("/node_modules/") || rel.startsWith("node_modules/")) continue;
    if (!/\.(?:md|sh|ts|json|yaml|yml)$/i.test(rel)) continue;
    if (isAllowlisted(rel)) continue;
    if (statSync(abs).size > 200_000) continue;

    const text = readFileSync(abs, "utf8");
    const lines = text.split(/\r?\n/);
    let inFence = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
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
      if (!inFence && rel.endsWith(".md") && line.includes("`Antigravity local `")) {
        findings.push({
          severity: "error",
          rule: "nested-backtick",
          file: `${rel}:${i + 1}`,
          message: `Broken nested backtick span: ${line.trim().slice(0, 120)}`,
        });
      }
      if (!inFence && rel === "skills/make-bot-ui/SKILL.md" && NESTED_BACKTICK_RE.test(line)) {
        const backtickCount = (line.match(/`/g) ?? []).length;
        if (backtickCount % 2 !== 0) {
          findings.push({
            severity: "error",
            rule: "nested-backtick",
            file: `${rel}:${i + 1}`,
            message: `Unbalanced backticks: ${line.trim().slice(0, 120)}`,
          });
        }
      }
    }
  }

  // 5. Optional agy plugin validate --strict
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
      `[validate] skills=${report.skillsCount} agents=${report.agentsCount} dmi=${report.dmiCount}/59 estTokens=${report.budgetTokensEstimate}/20000`
    );
    for (const f of report.findings) {
      console.log(`  [${f.severity.toUpperCase()}] ${f.rule} ${f.file}: ${f.message}`);
    }
    console.log(report.ok ? "[validate] PASS" : "[validate] FAIL");
  }
  process.exit(report.ok ? 0 : 1);
}
