/**
 * 文件职责：创建带测试库名称硬保护的集成测试 Runtime，提供常驻 HTTP server 与 Redis 状态清理。
 */
import { once } from "node:events";
import { Router } from "express";
import { APP_ENV, DB_NAME, REDIS_URL, REDIS_PREFIX } from "../../../src/env.js";
import { createNuxtContentRevalidator } from "../../../src/infrastructure/revalidation/nuxt-content-revalidator.js"; // @only nuxt
import { createRuntime } from "../../../src/runtime.js";

import type { AppRuntime } from "../../../src/runtime.js";
import type { Server } from "node:http";

// 测试默认不访问本机 Nuxt；回调用例显式配置测试地址并拦截 fetch。 // @only nuxt
export function createTestRuntime(
  revalidation: { url?: string; secret?: string } = {}, // @only nuxt
) {
  if (APP_ENV !== "test" || !/(^|[_-])test($|[_-])/i.test(DB_NAME)) {
    throw new Error(`拒绝运行集成测试：APP_ENV 必须为 test，且 DB_NAME 必须明确包含 test（当前 ${DB_NAME}）`);
  }
  const probe = Router().get("/test-public", (_req, res) => {
    res.sendStatus(200);
  });
  return createRuntime({
    extraRoutes: [probe],
    revalidator: createNuxtContentRevalidator(revalidation), // @only nuxt
  });
}

/** 从 redis:// URL 解析逻辑库索引；未指定时 Redis 默认使用 0 号库。 */
function redisDatabaseIndex(url: string): number {
  const path = new URL(url).pathname.replace(/^\//, "");
  return path === "" ? 0 : Number(path);
}

/** 即使两个项目共享测试逻辑库，也只清理本应用和测试数据库的键。 */
export async function resetRedisState(runtime: AppRuntime) {
  if (!REDIS_URL) return;

  const index = redisDatabaseIndex(REDIS_URL);
  if (!Number.isInteger(index) || index <= 0) {
    throw new Error(
      `拒绝清理 Redis：集成测试必须使用非 0 号逻辑库（当前 REDIS_URL 解析出 ${index}）。` +
        "请在 .env.test 的 REDIS_URL 末尾加上 /1。",
    );
  }

  await runtime.redis.connect();
  const client = runtime.redis.client;
  if (!client || APP_ENV !== "test" || !REDIS_PREFIX.startsWith("test:")) throw new Error("拒绝清理非测试键");
  for await (const keys of client.scanIterator({ MATCH: REDIS_PREFIX + "*", COUNT: 200 })) {
    if (keys.length) await client.unlink(keys);
  }
}

/**
 * 起一个供整个测试文件复用的 HTTP server。
 *
 * 必须显式起 server，并把它（而不是 Express app）交给 supertest：
 * 传 app 时 supertest 会为**每个请求**新建 http.Server + listen(0)，响应后再 close()。
 * 一个集成测试文件下来就是上百个短命 server，CPU 紧张时会出现请求根本没落到 Express 上、
 * 由更底层直接回一个空 404（text/html、content-length 0、且没有 x-request-id ——
 * 而 requestIdMiddleware 挂在最前面，凡是进过应用的响应都必然带这个头）。
 *
 * 表现出来就是「断言拿到一个毫不相关的状态码」这类随机失败：
 * 期望 200 得到 404、期望 409 得到 404、期望 200 得到 400。看着像业务逻辑错乱，
 * 其实是那次请求压根没经过业务逻辑。
 */
export async function startTestServer(runtime: AppRuntime): Promise<Server> {
  // 只有迁移历史和测试命名空间都通过检查，才能交给用例。初始化失败时 afterAll 不得清表。
  try {
    await runtime.connect();
    await resetRedisState(runtime);
    const server = runtime.app.listen(0, "127.0.0.1");
    await once(server, "listening");
    return server;
  } catch (error) {
    await runtime.disconnect();
    throw error;
  }
}

// @starter roles
/**
 * 把账号提升为 admin。
 *
 * 内容写接口要求 admin，而 register 出来的账号默认是 user —— 这正是重点：
 * 用例必须显式提权才能走通写流程，写接口对普通账号关闭这件事因此在测试里是可见的，
 * 而不是靠「大家都记得」。角色每次请求现查，所以提权对已签发的 token 立刻生效。
 */
export async function promoteToAdmin(runtime: AppRuntime, username: string): Promise<void> {
  const [affected] = await runtime.database.models.User.update({ role: "admin" }, { where: { username } });
  if (affected !== 1) throw new Error(`提升 admin 失败：找不到用户 ${username}`);
}

// @end
/** 关闭常驻 server；必须在断开数据库/Redis 之前调用，避免在途请求打到已关闭的连接池。 */
export function stopTestServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    // supertest 客户端走的是带 keep-alive 的 globalAgent，close() 不会主动断开空闲连接，
    // 不显式关掉的话 afterAll 要一直等到 keepAliveTimeout（默认 5 秒）才返回。
    server.closeAllConnections();
    server.close(() => resolve());
  });
}
