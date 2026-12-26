/** 文件职责：内容模块公开入口，接收 Repository/Revalidator Ports 并返回模块实例。 */
import { createContentController } from "./content.controller.js";
import { createContentRoutes } from "./content.routes.js";
import { createContentService } from "./content.service.js";

import type { ContentRepository } from "./ports/content-repository.port.js";
import type { ContentRevalidator } from "./ports/content-revalidator.port.js"; // @only news-write
import type { NewsWriter } from "./content.routes.js"; // @only news-write
export function createContentModule(
  repository: ContentRepository,
  writer?: NewsWriter & { revalidator?: ContentRevalidator }, // @only news-write
) {
  const service = createContentService(
    repository,
    writer?.revalidator, // @only news-write
  );
  const routes = createContentRoutes(
    createContentController(service),
    writer, // @only news-write
  );
  return { routes, service };
}
