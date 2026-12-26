import { afterEach, describe, expect, it, vi } from "vitest";
import { REDIS_PREFIX } from "../../../src/env.js";
import { redisCommand, REDIS_COMMAND_TIMEOUT_MS, type RedisConnection } from "../../../src/redis.js";
import { createRedisRateLimitStore } from "../../../src/infrastructure/rate-limit/redis-rate-limit.store.js";
import type { Options } from "express-rate-limit";

describe("Redis request deadlines", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not queue work on an open but reconnecting socket", async () => {
    const execute = vi.fn();
    const client = { isOpen: true, isReady: false } as NonNullable<RedisConnection["client"]>;
    await expect(redisCommand(client, execute)).rejects.toThrow("unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("bounds the wait even if a command has already left the client queue", async () => {
    vi.useFakeTimers();
    const client = { isReady: true } as NonNullable<RedisConnection["client"]>;
    const result = redisCommand(client, () => new Promise<void>(() => {}));
    const failure = expect(result).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(REDIS_COMMAND_TIMEOUT_MS);
    await failure;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries script initialization after a failed first request", async () => {
    const client = {
      isReady: false,
      sendCommand: vi.fn((args: string[]) => Promise.resolve(args[0] === "SCRIPT" ? "sha" : [1, 200])),
    };
    const store = createRedisRateLimitStore({ client } as unknown as RedisConnection, "test")!;
    expect(store.prefix).toBe(REDIS_PREFIX + "ratelimit:test:");
    await store.init?.({ windowMs: 60000 } as Options);
    await expect(store.increment("key")).rejects.toThrow("unavailable");
    client.isReady = true;
    await expect(store.increment("key")).resolves.toMatchObject({ totalHits: 1 });
  });
});
