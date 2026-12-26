/** 文件职责：用 Redis 实现认证模块的 TokenBlacklist Port。 */
import { REDIS_PREFIX, AUTH_TOKEN_BLACKLIST_ENABLED } from "../../env.js";
import type { TokenBlacklist } from "../../modules/auth/ports/token-blacklist.port.js";
import { redisCommand, type RedisConnection } from "../../redis.js";

const KEY_PREFIX = REDIS_PREFIX + "jwt:blacklist:";

export function createRedisTokenBlacklist(connection: RedisConnection): TokenBlacklist {
  const client = AUTH_TOKEN_BLACKLIST_ENABLED ? connection.client : null;
  return {
    async add(jti, ttlSeconds) {
      if (!client || ttlSeconds <= 0) return;
      await redisCommand(client, () => client.set(`${KEY_PREFIX}${jti}`, "1", { EX: ttlSeconds }));
    },
    async has(jti) {
      if (!client) return false;
      return (await redisCommand(client, () => client.exists(`${KEY_PREFIX}${jti}`))) === 1;
    },
  };
}
