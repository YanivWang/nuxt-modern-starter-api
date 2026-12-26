/**
 * 文件职责：Redis 相关环境变量行为测试。
 * 覆盖关闭 JWT 黑名单时 REDIS_URL 可省略，以及黑名单操作退化为空操作的场景。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_ENV = { ...process.env };

async function importFreshEnv(env: NodeJS.ProcessEnv) {
  vi.resetModules();
  process.env = { ...ORIGINAL_ENV, ...env };
  return import("../../src/env.js");
}

afterEach(() => {
  vi.resetModules();
  process.env = { ...ORIGINAL_ENV };
});

describe("redis env configuration", () => {
  it("allows REDIS_URL to be omitted when auth token blacklist is disabled", async () => {
    await expect(
      importFreshEnv({
        APP_ENV: "development",
        NODE_ENV: "development",
        JWT_SECRET: "a".repeat(32),
        DB_HOST: "127.0.0.1",
        DB_USER: "app_user",
        DB_PWD: "app_password_123456",
        DB_NAME: "nuxt_modern_starter_api",
        REDIS_URL: "",
        AUTH_TOKEN_BLACKLIST_ENABLED: "false",
      }),
    ).resolves.toMatchObject({
      AUTH_TOKEN_BLACKLIST_ENABLED: false,
      REDIS_URL: undefined,
    });
  });

  it("requires REDIS_URL by default in production", async () => {
    await expect(
      importFreshEnv({
        APP_ENV: "production",
        NODE_ENV: "production",
        JWT_SECRET: "a".repeat(32),
        DB_HOST: "mysql",
        DB_USER: "app_user",
        DB_PWD: "app_password_123456",
        DB_NAME: "nuxt_modern_starter_api",
        CORS_ORIGINS: "https://example.com",
        REDIS_URL: "",
      }),
    ).rejects.toThrow();
  });

  it("does not use the blacklist when Redis is configured only for rate limits", async () => {
    await importFreshEnv({ AUTH_TOKEN_BLACKLIST_ENABLED: "false", REDIS_URL: "redis://127.0.0.1:6379/1" });
    const { createRedisTokenBlacklist } = await import("../../src/infrastructure/auth/redis-token-blacklist.js");
    const { redisConnection } = await import("../../src/redis.js");
    expect(redisConnection.client).not.toBeNull();
    const blacklist = createRedisTokenBlacklist(redisConnection);
    await expect(blacklist.add("id", 10)).resolves.toBeUndefined();
    expect(await blacklist.has("id")).toBe(false);
  });

  it("makes jwt blacklist operations no-op when redis is disabled", async () => {
    await importFreshEnv({
      APP_ENV: "development",
      NODE_ENV: "development",
      JWT_SECRET: "a".repeat(32),
      DB_HOST: "127.0.0.1",
      DB_USER: "app_user",
      DB_PWD: "app_password_123456",
      DB_NAME: "nuxt_modern_starter_api",
      REDIS_URL: "",
      AUTH_TOKEN_BLACKLIST_ENABLED: "false",
    });

    const { createRedisTokenBlacklist } = await import("../../src/infrastructure/auth/redis-token-blacklist.js");
    const { redisConnection } = await import("../../src/redis.js");
    const blacklist = createRedisTokenBlacklist(redisConnection);

    await expect(blacklist.add("token-id", 60)).resolves.toBeUndefined();
    await expect(blacklist.has("token-id")).resolves.toBe(false);
  });
});
