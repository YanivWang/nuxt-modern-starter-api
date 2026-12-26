import { expect, it, vi } from "vitest";
import { createCleanupScheduler } from "../../../src/infrastructure/maintenance/cleanup.scheduler.js";
import { logger } from "../../../src/utils/logger.js";

it("runs independent cleanup tasks after failure and prevents overlap", async () => {
  const logged = vi.spyOn(logger, "error").mockImplementation(() => logger);
  try {
    const failing = vi.fn().mockRejectedValue(new Error("offline"));
    const next = vi.fn().mockResolvedValue({ removed: 1 });
    const scheduler = createCleanupScheduler({ failing, next });
    await Promise.all([scheduler.runOnce(), scheduler.runOnce()]);
    expect(next).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith("cleanup_failed", expect.objectContaining({ name: "failing" }));
    await scheduler.runOnce();
    expect(next).toHaveBeenCalledTimes(2);
  } finally {
    logged.mockRestore();
  }
});
