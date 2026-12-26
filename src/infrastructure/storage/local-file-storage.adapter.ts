/**
 * 文件职责：封装本地磁盘上传存储路径。
 * 当前上传实现落盘到仓库根 uploads/，并通过 /uploads 静态路径公开访问；对象存储接入前只维护这一个本地实现。
 */
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { APP_ENV } from "../../env.js";
import { projectRoot } from "../../utils/projectRoot.js";

import type { FileStorage } from "../../modules/upload/ports/file-storage.port.js";

// 公开文件、私有元数据和旧版清理目录共用这个根。即使单独启动测试也不会碰开发文件。
const testRoot = APP_ENV === "test" ? fs.mkdtempSync(path.join(tmpdir(), "starter-uploads-")) : undefined;
export const storageRoot = testRoot ?? projectRoot;
const uploadsRoot = path.join(storageRoot, "uploads");

export async function disposeTestStorage() {
  if (testRoot) await fs.promises.rm(testRoot, { recursive: true, force: true });
}

function ensureRoot() {
  fs.mkdirSync(uploadsRoot, { recursive: true });
}

function toPublicUrl(absPath: string) {
  const rel = path.relative(uploadsRoot, absPath).split(path.sep).join("/");
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("非法上传路径");
  }
  return `/uploads/${rel}`;
}

export const localFileStorage: FileStorage = {
  root: uploadsRoot,
  ensureRoot,
  toPublicUrl,
};
