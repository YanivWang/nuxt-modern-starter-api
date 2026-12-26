/**
 * 文件职责：公开内容用例。
 * 通过 ContentRepository 读写数据、按 locale 折叠双语字段，并在写操作成功后触发 ContentRevalidator。
 */
import type {
  LocalizedNewsArticle,
  LocalizedNewsSummary,
  NewsArticle,
  NewsListResult,
  SupportedLocale,
} from "./content.contract.js";
import type { ContentRepository } from "./ports/content-repository.port.js";
import type { ContentRevalidator } from "./ports/content-revalidator.port.js"; // @only news-write
import type { PaginationQuery } from "../../shared/http/pagination.js";

const SUPPORTED_LOCALES: SupportedLocale[] = ["zh-CN", "en-US"];

export function createContentService(
  repository: ContentRepository,
  revalidator?: ContentRevalidator, // @only news-write
) {
  const resolveLocale = (acceptLanguage: string | undefined, queryLocale?: string): SupportedLocale => {
    if (queryLocale && SUPPORTED_LOCALES.includes(queryLocale as SupportedLocale))
      return queryLocale as SupportedLocale;
    return acceptLanguage?.trim().toLowerCase().startsWith("en") ? "en-US" : "zh-CN";
  };

  // 返回类型显式标注为契约推导出的类型：折叠逻辑漏掉或多写一个字段会直接编译失败，
  // 而不是等到 OpenAPI 文档与真实响应对不上时才被人发现。
  const localizeSummary = (article: NewsArticle, locale: SupportedLocale): LocalizedNewsSummary => ({
    slug: article.slug,
    title: article.title[locale],
    description: article.description[locale],
    publishedAt: article.publishedAt,
  });

  const listNews = async (locale: SupportedLocale, pagination: PaginationQuery): Promise<NewsListResult> => {
    const { articles, total } = await repository.listNews(pagination);
    return {
      articles: articles.map((article) => localizeSummary(article, locale)),
      pagination: {
        total,
        limit: pagination.limit,
        offset: pagination.offset,
        // 用本页实际条数而不是 limit：最后一页不足一页时，按 limit 算会多报一页。
        hasMore: pagination.offset + articles.length < total,
      },
    };
  };
  const findNews = async (slug: string, locale: SupportedLocale): Promise<LocalizedNewsArticle | null> => {
    const article = await repository.findNews(slug);
    return article ? { ...localizeSummary(article, locale), body: article.body[locale] } : null;
  };

  // @starter news-write
  const createNews = async (article: NewsArticle) => {
    const created = await repository.createNews(article);
    if (created) revalidator?.revalidateNews(created.slug);
    return created;
  };
  const updateNews = async (
    slug: string,
    patch: Partial<Pick<NewsArticle, "title" | "description" | "body" | "publishedAt">>,
  ) => {
    const updated = await repository.updateNews(slug, patch);
    if (updated) revalidator?.revalidateNews(slug);
    return updated;
  };
  const deleteNews = async (slug: string) => {
    const deleted = await repository.deleteNews(slug);
    if (deleted) revalidator?.revalidateNews(slug);
    return deleted;
  };

  // @end
  return {
    resolveLocale,
    listNews,
    findNews,
    createNews, // @only news-write
    updateNews, // @only news-write
    deleteNews, // @only news-write
  };
}

export type ContentService = ReturnType<typeof createContentService>;
