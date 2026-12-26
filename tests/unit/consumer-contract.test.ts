import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { projectRoot } from "../../src/utils/projectRoot.js";

it("only reads explicit consumer bindings and rejects missing or stale copies", () => {
  const dir = mkdtempSync(join(tmpdir(), "contract-fixture-"));
  const env = { ...process.env };
  delete env.API_CONSUMER_ROOT;
  const run = (args: string[], bound?: string) =>
    spawnSync(process.execPath, ["scripts/check-consumer-contract.mjs", ...args], {
      cwd: projectRoot,
      env: bound === undefined ? env : { ...env, API_CONSUMER_ROOT: bound },
    }).status;
  try {
    expect(run([])).toBe(0);
    expect(run(["--consumer"])).not.toBe(0);
    expect(run(["--consumer", dir])).not.toBe(0);
    mkdirSync(join(dir, "contracts"));
    const file = join(dir, "contracts", "openapi.yaml");
    writeFileSync(file, "outdated");
    expect(run([], dir)).not.toBe(0);
    copyFileSync(join(projectRoot, "docs", "openapi.yaml"), file);
    expect(run(["--consumer", dir])).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
