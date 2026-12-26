/**
 * 文件职责：文档读取与保存用例。
 * 查询按 ownerId 过滤实现资源归属校验；保存在同一事务内把标题同步回关联 Project。
 */
import { toDocumentDto } from "./document.contract.js";

import type { AppDatabase } from "../../db/index.js";

export function createDocumentService(database: AppDatabase) {
  const { Document, Project } = database.models;

  async function findForUser(userId: number, documentId: string) {
    const document = await Document.findOne({ where: { id: documentId, ownerId: userId } });
    return document ? toDocumentDto(document) : null;
  }

  async function updateForUser(userId: number, documentId: string, payload: { title?: string; content?: string }) {
    // 只用首次读取定位父项目。两个写入口一律先锁项目，再锁文档。
    // 等锁期间项目可能被删除，必须在锁内重新核对归属和关联。
    const reference = await Document.findOne({
      where: { id: documentId, ownerId: userId },
      attributes: ["projectId"],
    });
    if (!reference) return null;

    return database.sequelize.transaction(async (transaction) => {
      const project = await Project.findOne({
        where: { id: reference.projectId, ownerId: userId },
        attributes: ["id"],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!project) return null;
      const document = await Document.findOne({
        where: { id: documentId, ownerId: userId, projectId: project.id },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!document) return null;

      const title = payload.title ?? document.title;
      await document.update({ title, content: payload.content ?? document.content }, { transaction });
      await Project.update({ title }, { where: { id: document.projectId, ownerId: userId }, transaction });
      return toDocumentDto(document);
    });
  }

  return { findForUser, updateForUser };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
