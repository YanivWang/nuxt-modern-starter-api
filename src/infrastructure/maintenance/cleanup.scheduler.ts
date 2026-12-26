/** 同一进程内不重入，独立任务失败不阻止后续清理。 */
import { CLEANUP_INTERVAL_MS } from "../../env.js";
import { logger, serializeError } from "../../utils/logger.js";

export type CleanupTask = () => Promise<Record<string, number>>;

export function createCleanupScheduler(tasks: Record<string, CleanupTask>) {
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  async function runOnce() {
    // 单实例内自我互斥：清理耗时超过间隔时不叠加执行。
    if (running) return;
    running = true;
    try {
      const totals: Record<string, number> = {};
      for (const [name, task] of Object.entries(tasks)) {
        try {
          Object.assign(totals, await task());
        } catch (error) {
          logger.error("cleanup_failed", { name, error: serializeError(error) });
        }
      }
      logger.info("cleanup_completed", totals);
    } finally {
      running = false;
    }
  }

  return {
    runOnce,
    start() {
      if (timer) return;
      timer = setInterval(() => void runOnce(), CLEANUP_INTERVAL_MS);
      // unref 让定时器不阻止进程退出，优雅关闭时无需等待下一次触发。
      timer.unref();
      logger.info("cleanup_scheduler_started", { intervalMs: CLEANUP_INTERVAL_MS });
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    },
  };
}

export type CleanupScheduler = ReturnType<typeof createCleanupScheduler>;
