/**
 * 文件职责：管理可选 Redis 客户端生命周期。
 * 只要配置了 REDIS_URL 就建立连接：Redis 同时服务于 JWT 黑名单、分布式限流和登录失败计数，
 * 因此它的启用条件是「有没有配地址」，而不是某一个功能开关。
 */
import { createClient } from "redis";

import { AUTH_TOKEN_BLACKLIST_ENABLED, REDIS_URL } from "./env.js";
import { logger, serializeError } from "./utils/logger.js";

export const REDIS_COMMAND_TIMEOUT_MS = 1000;
const client = REDIS_URL
  ? createClient({
      url: REDIS_URL,
      disableOfflineQueue: true,
      commandOptions: { timeout: REDIS_COMMAND_TIMEOUT_MS },
      socket: { connectTimeout: 3000 },
    })
  : null;

client?.on("error", (err) => {
  logger.error("redis_client_error", { error: serializeError(err) });
});

// node-redis 的命令超时只覆盖待发送队列。已经发出但未收到回复的命令也要有等待上限。
export async function redisCommand<T>(connection: NonNullable<typeof client>, execute: () => Promise<T>): Promise<T> {
  if (!connection.isReady) throw new Error("Redis unavailable");
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      execute(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Redis command timed out")), REDIS_COMMAND_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// 只在启动时建立连接。请求期间由客户端自动重连，任何调用方都不等待重连。
let connecting: Promise<void> | undefined;

async function connect() {
  if (!client) {
    logger.warn("redis_disabled", { reason: "REDIS_URL 未配置", blacklistEnabled: AUTH_TOKEN_BLACKLIST_ENABLED });
    return;
  }
  if (connecting) return connecting;
  if (client.isReady) return;
  if (client.isOpen) throw new Error("Redis reconnecting");

  connecting = client
    .connect()
    .then(async () => {
      await redisCommand(client, () => client.ping());
      logger.info("redis_connected");
    })
    .finally(() => {
      connecting = undefined;
    });
  return connecting;
}

async function disconnect() {
  if (client?.isOpen) client.destroy();
}

export const redisConnection = { client, connect, disconnect };
export type RedisConnection = typeof redisConnection;
