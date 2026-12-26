/** 文件职责：唯一组合根，选择基础设施 Adapter、组装业务模块并管理依赖生命周期。 */
import { createApp } from "./app.js";
import { database } from "./db/index.js";
import type { Router } from "express";
import { REFRESH_TOKEN_RETENTION_DAYS } from "./env.js";
import { UPLOAD_TEMP_RETENTION_HOURS } from "./env.js"; // @only chunks
import { NEWS_PATHS, NUXT_REVALIDATE_URL, REVALIDATE_SECRET } from "./env.js"; // @only nuxt
import { createRedisLoginAttemptTracker } from "./infrastructure/auth/redis-login-attempt-tracker.js";
import { createRedisTokenBlacklist } from "./infrastructure/auth/redis-token-blacklist.js";
import { createSequelizeContentRepository } from "./infrastructure/content/sequelize-content.repository.js"; // @only news
import { createCleanupScheduler } from "./infrastructure/maintenance/cleanup.scheduler.js";
import { createMetrics } from "./infrastructure/observability/metrics.js";
import { createRedisRateLimitStore } from "./infrastructure/rate-limit/redis-rate-limit.store.js";
import { createNuxtContentRevalidator } from "./infrastructure/revalidation/nuxt-content-revalidator.js"; // @only nuxt
import { localFileStorage } from "./infrastructure/storage/local-file-storage.adapter.js"; // @only files
import { localLargeUploadStorage } from "./infrastructure/storage/local-large-upload.adapter.js"; // @only chunks
import {
  createAuthRateLimitMiddleware,
  createGlobalRateLimitMiddleware,
  createStaticRateLimitMiddleware, // @only files
} from "./middlewares/rateLimit.middleware.js";
import { createRequireRole } from "./middlewares/requireRole.middleware.js"; // @only news-write
import { createAuthModule } from "./modules/auth/index.js";
import { createContentModule } from "./modules/content/index.js"; // @only news
import { createDocumentModule } from "./modules/document/index.js"; // @only example
import { createImageRoutes } from "./modules/upload/index.js"; // @only images
import { createChunkRoutes } from "./modules/upload/index.js"; // @only chunks
import { uploadError } from "./modules/upload/index.js"; // @only files
import { createUserModule } from "./modules/user/index.js";
import { createWorkspaceModule } from "./modules/workspace/index.js"; // @only example
import { redisConnection } from "./redis.js";
import { createHealthRoutes } from "./routes/health.routes.js";

export function createRuntime({
  extraRoutes = [] as Router[],
  // @starter nuxt
  revalidator = createNuxtContentRevalidator({
    url: NUXT_REVALIDATE_URL,
    secret: REVALIDATE_SECRET,
    roots: NEWS_PATHS,
  }),
  // @end
} = {}) {
  const blacklist = createRedisTokenBlacklist(redisConnection);
  const loginAttempts = createRedisLoginAttemptTracker(redisConnection);
  // 限流计数走 Redis：内存 store 在多实例下会让实际阈值变成配置值 × 实例数。
  const globalRateLimit = createGlobalRateLimitMiddleware(createRedisRateLimitStore(redisConnection, "global"));
  const authRateLimit = createAuthRateLimitMiddleware(createRedisRateLimitStore(redisConnection, "auth"));
  const staticRateLimit = createStaticRateLimitMiddleware(createRedisRateLimitStore(redisConnection, "static")); // @only files
  const metrics = createMetrics();

  const auth = createAuthModule(database, blacklist, loginAttempts, authRateLimit);
  const user = createUserModule(database, auth.authMiddleware);
  // @starter news-write
  // 角色的权威来源是 Users 表，由用户模块提供查询；授权中间件在组合根装配，
  // 内容模块只拿到一个已经装好的守卫，不需要知道角色存在哪里。
  const requireAdmin = createRequireRole(user.findRole)("admin");
  // @end
  // @starter news
  const content = createContentModule(
    createSequelizeContentRepository(database.models.NewsArticle),
    // @starter news-write
    {
      auth: auth.authMiddleware,
      requireAdmin,
      revalidator, // @only nuxt
    },
    // @end
  );
  // @end
  const workspace = createWorkspaceModule(database, auth.authMiddleware); // @only example
  const document = createDocumentModule(database, auth.authMiddleware); // @only example
  const cleanup = createCleanupScheduler({
    sessions: async () => ({ removedRefreshTokens: await auth.sessions.purgeExpired(REFRESH_TOKEN_RETENTION_DAYS) }),
    // @starter chunks
    chunks: async () => {
      const uploads = await localLargeUploadStorage.purgeStale(UPLOAD_TEMP_RETENTION_HOURS);
      return {
        removedUploadDirs: uploads.removedUploads,
        removedUploadSessions: uploads.removedSessions,
        removedUploadMarkers: uploads.removedMarkers,
      };
    },
    // @end
  });

  const app = createApp({
    healthRoutes: createHealthRoutes(database, redisConnection),
    metricsRoutes: metrics.routes,
    beforeJson: [document.routes], // @only example
    apiRoutes: [
      auth.routes,
      content.routes, // @only news
      user.routes,
      workspace.routes, // @only example
      createImageRoutes(auth.authMiddleware, localFileStorage), // @only images
      createChunkRoutes(auth.authMiddleware, localLargeUploadStorage), // @only chunks
      ...extraRoutes,
    ],
    publicFiles: { path: "/uploads", root: localFileStorage.root, limiter: staticRateLimit }, // @only files
    errorHandlers: [uploadError], // @only files
    globalRateLimit,

    metricsMiddleware: metrics.middleware,
  });

  return {
    app,
    database,
    redis: redisConnection,
    metrics,
    cleanup,
    async connect() {
      await database.connect();
      await redisConnection.connect();
      localFileStorage.ensureRoot(); // @only files
    },
    async disconnect() {
      cleanup.stop();
      await Promise.allSettled([database.disconnect(), redisConnection.disconnect()]);
    },
  };
}

export type AppRuntime = ReturnType<typeof createRuntime>;
