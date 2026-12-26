/**
 * 文件职责：为 express-rate-limit 提供基于 Redis 的共享计数存储。
 * 默认的内存 store 每个进程各算各的：N 个实例部署时实际放行量会变成配置值的 N 倍，
 * 限流在水平扩容后形同虚设。共享 store 让阈值在整个集群内保持一致。
 */
import { RedisStore } from "rate-limit-redis";

import { REDIS_PREFIX } from "../../env.js";
import { redisCommand, type RedisConnection } from "../../redis.js";
import { logger } from "../../utils/logger.js";

import type { Options, Store } from "express-rate-limit";

const KEY_PREFIX = REDIS_PREFIX + "ratelimit:";

export function createRedisRateLimitStore(connection: RedisConnection, scope: string): Store | undefined {
  const { client } = connection;
  if (!client) {
    logger.warn("rate_limit_store_fallback", {
      scope,
      reason: "REDIS_URL 未配置，限流退化为单进程内存计数，多实例部署下阈值不准确",
    });
    return undefined;
  }

  // 中间件构造时 Redis 尚未连接。按需加载脚本，失败后允许下一次请求重新初始化。
  const prefix = `${KEY_PREFIX}${scope}:`;
  let config: Options;
  let pending: Promise<RedisStore> | undefined;
  const openStore = async () => {
    const store = new RedisStore({
      prefix,
      sendCommand: (...args: string[]) => redisCommand(client, () => client.sendCommand(args)),
    });
    await store.init(config);
    return store;
  };

  async function useStore<T>(run: (store: RedisStore) => Promise<T>) {
    const current = (pending ??= openStore());
    try {
      return await run(await current);
    } catch (error) {
      // Redis 重启时脚本可能被清空。加载失败的 Promise 不能永久缓存。
      if (pending === current) pending = undefined;
      throw error;
    }
  }
  return {
    // express-rate-limit 用 prefix 区分同一请求的全局和认证计数。
    prefix,
    init(options) {
      config = options;
    },
    increment: (key) => useStore((store) => store.increment(key)),
    get: (key) => useStore((store) => store.get(key)),
    decrement: (key) => useStore((store) => store.decrement(key)),
    resetKey: (key) => useStore((store) => store.resetKey(key)),
  };
}
