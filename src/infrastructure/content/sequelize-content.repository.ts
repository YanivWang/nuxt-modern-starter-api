/** 使用 Sequelize 读写新闻。 */
import { readPageSnapshot } from "../../db/page-snapshot.js";

import type { NewsArticle } from "../../modules/content/content.contract.js";
import type { NewsArticleModel } from "../../modules/content/news-article.model.js";
import type { ContentRepository } from "../../modules/content/ports/content-repository.port.js";
import type { UniqueConstraintError } from "sequelize"; // @only news-write

type NewsArticleStatic = typeof NewsArticleModel;

/** 列表次序：先按发布日期，同日期再按入库时间，都取新的在前。 */
const LIST_ORDER = [
  ["publishedAt", "DESC"],
  ["createdAt", "DESC"],
  ["id", "DESC"],
] as const;

function toArticle(row: NewsArticleModel): NewsArticle {
  return {
    slug: row.slug,
    title: row.title,
    description: row.description,
    body: row.body,
    publishedAt: row.publishedAt,
  };
}

// @starter news-write
function isUniqueConstraintError(error: unknown): error is UniqueConstraintError {
  return error instanceof Error && error.name === "SequelizeUniqueConstraintError";
}

// @end
export function createSequelizeContentRepository(NewsArticle: NewsArticleStatic): ContentRepository {
  return {
    async listNews({ limit, offset }) {
      const { rows, count } = await readPageSnapshot(NewsArticle.sequelize, (transaction) =>
        NewsArticle.findAndCountAll({
          transaction,
          order: LIST_ORDER.map((entry) => [...entry]),
          limit,
          offset,
        }),
      );
      return { articles: rows.map(toArticle), total: count };
    },

    async findNews(slug) {
      const row = await NewsArticle.findOne({ where: { slug } });
      return row ? toArticle(row) : null;
    },

    // @starter news-write
    async createNews(article) {
      try {
        const row = await NewsArticle.create(article);
        return toArticle(row);
      } catch (error) {
        // 先查后插会在并发下漏判，唯一索引才是判据；撞索引即视为 slug 已存在。
        if (isUniqueConstraintError(error)) return null;
        throw error;
      }
    },

    async updateNews(slug, patch) {
      const row = await NewsArticle.findOne({ where: { slug } });
      if (!row) return null;
      await row.update(patch);
      return toArticle(row);
    },

    async deleteNews(slug) {
      const removed = await NewsArticle.destroy({ where: { slug } });
      return removed > 0;
    },

    // @end
  };
}
