/** 文件职责：通过 HTTP 调用 Nuxt revalidate 接口实现 ContentRevalidator Port。 */
import { logger, serializeError } from "../../utils/logger.js";

import type { ContentRevalidator } from "../../modules/content/ports/content-revalidator.port.js";

export const getNewsRevalidatePaths = (slug: string, roots: readonly string[] = ["/news", "/en/news"]) => {
  const normalized = slug.trim();
  return roots.flatMap((root) => [root, `${root}/${normalized}`]);
};

export function createNuxtContentRevalidator(options: {
  url?: string;
  secret?: string;
  roots?: readonly string[];
}): ContentRevalidator {
  async function revalidate(paths: readonly string[]) {
    const uniquePaths = [...new Set(paths.map((path) => path.trim()).filter(Boolean))];
    if (!options.url || !options.secret || uniquePaths.length === 0) return;
    try {
      const response = await fetch(options.url, {
        signal: AbortSignal.timeout(5000),
        method: "POST",
        headers: { "content-type": "application/json", "x-revalidate-secret": options.secret },
        body: JSON.stringify({ paths: uniquePaths }),
      });
      await response.body?.cancel();
      if (!response.ok) {
        logger.warn("revalidate_failed", { status: response.status });
      }
    } catch (error) {
      logger.warn("revalidate_failed", { error: serializeError(error) });
    }
  }

  return { revalidateNews: (slug) => void revalidate(getNewsRevalidatePaths(slug, options.roots)) };
}
