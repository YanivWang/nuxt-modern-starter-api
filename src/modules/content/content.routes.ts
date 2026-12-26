/** 匿名只读，管理路由需同时提供认证和授权。 */
import express from "express";

import { asyncHandler } from "../../middlewares/asyncHandler.js";
import { validate } from "../../middlewares/validate.middleware.js";
import {
  createNewsSchema, // @only news-write
  getPricingSchema, // @only example
  listNewsSchema,
  newsSlugSchema,
  patchNewsSchema, // @only news-write
} from "./content.schema.js";

import type { AuthMiddleware } from "../../middlewares/auth.middleware.js"; // @only news-write
import type { ContentController } from "./content.controller.js";
import type { RequestHandler } from "express"; // @only news-write

// @starter news-write
export type NewsWriter = { auth: AuthMiddleware; requireAdmin: RequestHandler };
// @end

export function createContentRoutes(
  controller: ContentController,
  writer?: NewsWriter, // @only news-write
) {
  const router = express.Router();
  router.get("/content/news", validate(listNewsSchema), asyncHandler(controller.listNews, "获取新闻列表失败"));
  router.get("/content/pricing", validate(getPricingSchema), asyncHandler(controller.getPricing, "获取定价页内容失败")); // @only example
  router.get("/content/news/:slug", validate(newsSlugSchema), asyncHandler(controller.getNews, "获取新闻详情失败"));
  // @starter news-write
  if (writer) {
    const { auth, requireAdmin } = writer;
    router.post(
      "/content/news",
      auth,
      requireAdmin,
      validate(createNewsSchema), // @only news-write
      asyncHandler(controller.createNews, "创建新闻失败"),
    );
    router.patch(
      "/content/news/:slug",
      auth,
      requireAdmin,
      validate(patchNewsSchema), // @only news-write
      asyncHandler(controller.patchNews, "更新新闻失败"),
    );
    router.delete(
      "/content/news/:slug",
      auth,
      requireAdmin,
      validate(newsSlugSchema),
      asyncHandler(controller.deleteNews, "删除新闻失败"),
    );
  }
  // @end
  return router;
}
