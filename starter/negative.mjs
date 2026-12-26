/** 在一次性副本里故意制造三种缺陷。检查应针对指定原因失败，不能将任意非零退出当成通过。 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";

const base = path.resolve(process.argv[2]);
const scratch = fs.mkdtempSync(path.join(tmpdir(), "starter-negative-"));
try {
  for (const file of [
    "src",
    "scripts",
    "tests",
    "tsconfig.json",
    "tsconfig.base.json",
    "vitest.config.ts",
    "package.json",
    ".env.test",
  ]) {
    fs.cpSync(path.join(base, file), path.join(scratch, file), { recursive: true });
  }
  fs.symlinkSync(path.join(base, "node_modules"), path.join(scratch, "node_modules"), "junction");
  const vitest = ["node_modules/vitest/vitest.mjs", "run"];
  function reject(args, marker) {
    const result = spawnSync(process.execPath, args, {
      cwd: scratch,
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1", APP_ENV: "test", NODE_ENV: "test" },
    });
    assert.ok(result.status > 0, `检查未按预期失败 ${args}`);
    assert.match(result.stdout + result.stderr, marker);
  }
  const runtime = path.join(scratch, "src/runtime.ts");
  const original = fs.readFileSync(runtime, "utf8");
  fs.writeFileSync(runtime, original.replace("user.routes,", ""));
  reject([...vitest, "tests/unit/assembly.test.ts"], /get \/api\/v1\/me/);
  fs.writeFileSync(runtime, original);
  const migrations = path.join(scratch, "src/db/migrations");
  fs.unlinkSync(path.join(migrations, fs.readdirSync(migrations)[0]));
  reject([...vitest, "tests/unit/migrator.test.ts"], /缺少必需迁移/);
  fs.appendFileSync(runtime, '\nimport { createImageRoutes } from "./modules/upload/index.js";\n');
  reject(["scripts/validate-architecture.mjs"], /missing import .*upload/);
  console.log("已确认漏挂路由、缺迁移及未选模块导入均会被拒绝");
} finally {
  fs.rmSync(scratch, { force: true, recursive: true });
}
