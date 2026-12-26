/** 在独立生成的工程运行 pnpm check 之后执行。仅使用产物自己的运行时依赖。 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs";
import { once } from "node:events";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { selectFeatures } from "./features.mjs";

const [, , destination, features] = process.argv;
const dir = resolve(destination);
const { has } = selectFeatures(features ? features.split(",") : []);
const read = (file) => fs.readFileSync(resolve(dir, file), "utf8");
const exists = (file) => fs.existsSync(resolve(dir, file));
const load = (file) => import(pathToFileURL(resolve(dir, "dist", file)));
const pkg = JSON.parse(read("package.json"));
assert.equal(process.env.APP_ENV, "test");
const { DB_NAME } = await load("env.js");
assert.equal(DB_NAME, pkg.name.replaceAll("-", "_") + "_test");
assert.ok(!exists(".github/CODEOWNERS"));
assert.equal(exists("src/modules/upload"), has("files"));
assert.equal(exists("src/modules/content"), has("news"));
assert.equal(exists("src/modules/document"), false);
assert.equal(exists("src/modules/workspace"), false);
assert.equal(exists("src/infrastructure/revalidation"), has("nuxt"));
assert.equal(exists("scripts/grant-admin.ts"), has("roles"));
assert.equal(exists("src/middlewares/optionalAuth.middleware.ts"), has("optional-auth"));
assert.equal(exists("tests/setup-storage.ts"), has("files"));
assert.equal(Boolean(pkg.dependencies.multer), has("files"));
assert.equal(read("pnpm-lock.yaml").includes("multer@"), has("files"));
const compose = read("docker/docker-compose.yaml");
assert.equal(compose.includes("app_data:"), has("chunks"));
assert.equal(compose.includes("app_uploads:"), has("files"));
assert.equal(compose.includes("NUXT_REVALIDATE_URL"), has("nuxt"));
assert.equal(read("docker/nginx/gateway.docker.conf").includes("location /uploads/"), has("files"));
const { generateOpenApiSpec } = await load("openapi.js");
const spec = generateOpenApiSpec();
const operations = Object.entries(spec.paths).filter(([path]) => path.startsWith("/api/v1/"));
const expectedPaths = 6 + 2 * has("news") + 2 * has("images") + 5 * has("chunks");
const expectedOps = expectedPaths + 1 + 3 * has("news-write");
assert.equal(operations.length, expectedPaths);
assert.equal(operations.flatMap(([, ops]) => Object.keys(ops)).length, expectedOps);
assert.doesNotMatch(JSON.stringify(spec), /Pricing|ProjectDto|DocumentDto|isMarried|birthday|gender|father/);
const { createRuntime } = await load("runtime.js");
const runtime = createRuntime();
const server = runtime.app.listen(0, "127.0.0.1");
try {
  await once(server, "listening");
  await runtime.connect();
  const db = runtime.database.sequelize.getQueryInterface();
  const tables = ["SequelizeMeta", "Users", "UserProfiles", "UserRefreshTokens"];
  if (has("news")) tables.push("NewsArticles");
  assert.deepEqual((await db.showAllTables()).sort(), tables.sort());
  assert.equal(Object.keys(runtime.database.models).length, tables.length - 1);
  const columns = await db.describeTable("Users");
  assert.equal(Boolean(columns.role), has("roles"));
  assert.match(columns.avatar.type, /VARCHAR\(500\)/i);
  const profile = ["id", "userId", "nickname", "createdAt", "updatedAt"];
  if (has("profile")) profile.push("company", "jobTitle", "university", "bio");
  assert.deepEqual(Object.keys(await db.describeTable("UserProfiles")).sort(), profile.sort());
  if (!has("files")) assert.ok(!exists("uploads") && !exists(".data"));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, status, method = "GET") => {
    const response = await fetch(base + path, { method });
    assert.equal(response.status, status, method + " " + path);
    return response.json();
  };
  await request("/ready", 200);
  await request("/api/v1/projects", 404);
  await request("/api/v1/documents/x", 404);
  await request("/api/v1/content/pricing", 404);
  const news = await request("/api/v1/content/news", has("news") ? 200 : 404);
  if (has("news")) assert.deepEqual(news.data.articles, []);
  await request("/api/v1/content/news", has("news-write") ? 401 : 404, "POST");
  await request("/api/v1/uploads", has("images") ? 401 : 404, "POST");
  await request("/api/v1/uploads/large/init", has("chunks") ? 401 : 404, "POST");
  if (has("roles")) {
    const username = "role-" + randomUUID();
    const user = await runtime.database.models.User.create({ username, password: "test-only" });
    try {
      const grant = (...args) =>
        execFileSync(process.execPath, ["--import", "tsx", "scripts/grant-admin.ts", username, ...args], { cwd: dir });
      assert.equal(user.role, "user");
      grant();
      assert.equal((await user.reload()).role, "admin");
      grant("--revoke");
      assert.equal((await user.reload()).role, "user");
    } finally {
      await user.destroy();
    }
  }
  if (has("optional-auth")) {
    const { createOptionalAuthMiddleware } = await load("middlewares/optionalAuth.middleware.js");
    const middleware = createOptionalAuthMiddleware({
      resolve: async (token) => (token === "known" ? { id: 1 } : null),
    });
    for (const [headers, expected] of [
      [{}, undefined],
      [{ authorization: "Bearer invalid" }, undefined],
      [{ authorization: "Bearer known" }, 1],
      [{ cookie: "access_token=known" }, 1],
    ]) {
      const req = { headers };
      await new Promise((resolve, reject) => middleware(req, {}, (error) => (error ? reject(error) : resolve())));
      assert.equal(req.user?.id, expected);
    }
  }
  console.log(pkg.name, operations.length, "paths", expectedOps, "operations", tables.length - 1, "tables");
} finally {
  server.close();
  server.closeAllConnections();
  await runtime.disconnect();
  if (has("files")) await (await load("infrastructure/storage/local-file-storage.adapter.js")).disposeTestStorage();
}
