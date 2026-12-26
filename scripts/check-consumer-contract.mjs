#!/usr/bin/env node
/** 仅在显式绑定消费者时读取副本，绑定后缺失和漂移都阻断交付。 */
import { parseArgs } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SPEC = resolve(ROOT, "docs", "openapi.yaml");

const { values } = parseArgs({ options: { consumer: { type: "string" } } });
const binding = values.consumer ?? process.env.API_CONSUMER_ROOT;
if (binding === undefined) {
  console.log("[consumer-contract] 未绑定消费者，跳过副本比对");
  process.exit(0);
}
if (!binding.trim()) throw new Error("消费者目录不能为空");
const consumerRoot = resolve(binding);
const vendored = resolve(consumerRoot, "contracts", "openapi.yaml");
if (!existsSync(vendored)) throw new Error(`绑定的契约副本不存在：${vendored}`);

if (!existsSync(SPEC)) {
  console.error("[consumer-contract] 缺少 docs/openapi.yaml。修复：pnpm openapi:generate");
  process.exit(1);
}

if (readFileSync(SPEC, "utf8") !== readFileSync(vendored, "utf8")) {
  console.error(
    "[consumer-contract] 前端引入的契约副本已落后于本仓库。\n" +
      `  修复：在 ${consumerRoot} 执行 pnpm contract:sync，` +
      "然后跑它的 pnpm test 看契约测试是否变红，按需调整 adapter、类型与 E2E 桩后端。",
  );
  process.exit(1);
}

console.log("[consumer-contract] 前端引入副本与本仓库一致");
