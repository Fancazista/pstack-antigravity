import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface DeferredPath {
  readonly from: string;
  readonly to: string;
}

export interface UpstreamPin {
  readonly schemaVersion: 1;
  readonly repo: string;
  readonly path: string;
  readonly branch: string;
  readonly sha: string;
  readonly syncedAt: string;
  readonly license: string;
  readonly keepUntouched: readonly string[];
  readonly deferredPaths: readonly DeferredPath[];
  readonly preserveDisableModelInvocation: readonly string[];
  readonly portOnlyPaths: readonly string[];
}

export function loadUpstreamPin(repoRoot: string): UpstreamPin {
  const filePath = join(repoRoot, "UPSTREAM.json");
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<UpstreamPin>;
  if (parsed.schemaVersion !== 1 || !parsed.repo || !parsed.path || !parsed.sha) {
    throw new Error(`Invalid UPSTREAM.json at ${filePath}`);
  }
  if (!Array.isArray(parsed.preserveDisableModelInvocation)) {
    throw new Error(`UPSTREAM.json missing preserveDisableModelInvocation array`);
  }
  return parsed as UpstreamPin;
}
