/**
 * 文件职责：文档接口入参 schema。
 */
import { z } from "zod";

const TITLE_LIMIT = 160;
export const DOCUMENT_CONTENT_LIMIT = 10_000_000;
// Zod 按 UTF-16 码元计长。JSON 的 Unicode 转义最多占 6 字节，另留字段名和结构空间。
export const DOCUMENT_JSON_LIMIT_BYTES = 6 * (DOCUMENT_CONTENT_LIMIT + TITLE_LIMIT) + 1024;

export const documentIdParamsSchema = z.object({
  params: z.object({
    documentId: z.string().uuid("documentId 必须是 UUID"),
  }),
});

export const patchDocumentSchema = z.object({
  params: documentIdParamsSchema.shape.params,
  body: z.object({
    title: z.string().trim().min(1, "文档标题不能为空").max(TITLE_LIMIT, "文档标题最多 160 个字符").optional(),
    content: z.string().max(DOCUMENT_CONTENT_LIMIT, "文档内容过大").optional(),
  }),
});

export type ValidatedDocumentIdParamsSchema = z.infer<typeof documentIdParamsSchema>;
export type ValidatedPatchDocumentSchema = z.infer<typeof patchDocumentSchema>;
