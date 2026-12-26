import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { configure, packageFor } from "./config.mjs";
import { includeFile, migrations, render, selectFeatures } from "./features.mjs";
import { lockfileFor } from "./lockfile.mjs";

const root = path.dirname(import.meta.dirname);
const { values, positionals } = parseArgs({
  options: { name: { type: "string" }, features: { type: "string" }, "port-base": { type: "string" } },
  allowPositionals: true,
});
if (positionals.length !== 1)
  throw new Error("用法 pnpm create:starter <新目录> [--name demo-api] [--features news,images] [--port-base 22000]");
const target = path.resolve(positionals[0]);
const name = values.name ?? path.basename(target);
if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) || name.length > 48 || name === "nuxt-modern-starter-api")
  throw new Error("请使用独立的小写项目名，最多 48 个字符，可用单个连字符分段");
const selection = selectFeatures(values.features?.split(",") ?? []);
const offset = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 5000, 0);
const port = Number(values["port-base"] ?? 15000 + offset * 5);
if (!Number.isInteger(port) || port < 1024 || port > 65531) throw new Error("端口起点须为 1024 至 65531 的整数");
const parent = fs.realpathSync(path.dirname(target));
if (parent === root || parent.startsWith(root + path.sep)) throw new Error("请在脚手架仓库外生成独立项目");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const manifest = packageFor(JSON.parse(read("package.json")), name, selection);
const lockfile = lockfileFor(read("pnpm-lock.yaml"), manifest);
fs.mkdirSync(target);
function write(file, text) {
  const dest = path.join(target, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text, { flag: "wx" });
}
function copy(file) {
  const content = render(read(file), selection, file);
  write(file, configure(file, content, name, selection, port));
}

// 不复制本地 .env、上传、Git 身份、文档站和运行产物。
for (const file of [
  ".dockerignore",
  ".editorconfig",
  ".env.example",
  ".env.production.example",
  ".env.test",
  ".github/workflows/ci.yml",
  ".github/dependabot.yml",
  ".gitignore",
  ".nvmrc",
  ".prettierignore",
  ".prettierrc.json",
  "docker/Dockerfile",
  "docker/Dockerfile.dev",
  "docker/docker-compose.base.yaml",
  "docker/docker-compose.dev.yaml",
  "docker/docker-compose.yaml",
  "docker/nginx/gateway.docker.conf",
  "eslint.config.js",
  "nodemon.json",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "tsconfig.build.json",
  "tsconfig.json",
  "vitest.config.ts",
  "vitest.integration.config.ts",
])
  copy(file);
for (const folder of ["src", "scripts", "tests"]) {
  const dir = path.join(root, folder);
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(ts|mjs)$/.test(entry.name)) continue;
    const file = path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (includeFile(file, selection)) copy(file);
  }
}
const chain = migrations(name, selection);
for (const { file, id } of chain) write("src/db/migrations/" + id, render(read(file), selection, file));
write(
  "src/db/baseline.ts",
  `export const baseline = ${JSON.stringify(chain.map((m) => m.id.replace(/\.ts$/, ".js")))};\n`,
);
write("package.json", JSON.stringify(manifest, null, 2));
write("pnpm-lock.yaml", lockfile);
write(
  "README.md",
  `# ${name}

本工程是独立的 Express 后端。选装模块为 ${selection.modules.join(", ") || "无"}。

1. 使用 Node 22 和 pnpm 10.17.0，执行 pnpm install --frozen-lockfile。
2. 将 .env.example 复制为 .env.development，替换密钥和密码。执行 pnpm docker:dev，网关端口为 ${port}，数据库与 Redis 的宿主端口为 ${port + 1}、${port + 2}。本机单独运行 pnpm dev 时 API 端口为 ${port + 4}。
3. 只在独立空库初始化。开发环境启动会执行迁移，生产使用 pnpm build 和 pnpm db:migrate:prod，或 pnpm docker:prod。请替换 .env.production.example 中的所有占位值，使用独立的 Compose 项目名、数据库和 Redis 命名空间。
4. 创建单独的 ${name.replaceAll("-", "_")}_test 测试库并仅向测试用户授权该库，核对 .env.test 的 MySQL 和 Redis 连接，按需用 .env.test.local 覆盖。pnpm check 会清理测试数据。
5. 接口见 docs/openapi.yaml。变更后执行 pnpm openapi:generate 和 pnpm format。可用 API_CONSUMER_ROOT 显式绑定消费者契约。
${selection.has("roles") ? "\n管理员授权使用 pnpm db:grant-admin <username>，已有登录令牌在下次请求时采用新角色。\n" : ""}${selection.has("nuxt") ? "\n同时设置 NUXT_REVALIDATE_URL、REVALIDATE_SECRET 才发送通知。NEWS_PATHS 指定逗号分隔的列表页路径。\n" : ""}${selection.has("files") ? "\n静态上传目录仅用于公开文件。使用本地磁盘时保持单实例并持久化对应卷。\n" : ""}`,
);
const run = (command, args) =>
  execFileSync(command, args, {
    cwd: target,
    stdio: "inherit",
    env: { ...process.env, APP_ENV: "test", NODE_ENV: "test" },
  });
// 临时借用创建工具的依赖生成当前源码对应的契约。产物无需回链到本仓库。
const link = path.join(target, "node_modules");
fs.symlinkSync(path.join(root, "node_modules"), link, "junction");
try {
  run(process.execPath, ["--import", "tsx", "scripts/generate-openapi.ts"]);
  run(process.execPath, [
    path.join(root, "node_modules/prettier/bin/prettier.cjs"),
    ".",
    "--write",
    "--log-level",
    "warn",
  ]);
  run(process.execPath, ["scripts/validate-architecture.mjs"]);
} finally {
  fs.unlinkSync(link);
}
console.log("后端已生成", target, selection.modules);
