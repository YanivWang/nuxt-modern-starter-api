import multer from "multer";
import { fail } from "../../utils/response.js";
import type { ErrorRequestHandler } from "express";

export const uploadError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  // 上传错误优先归一化为业务可读文案，避免把 multer 内部错误码直接暴露给客户端。
  if (error instanceof multer.MulterError) {
    const map: Record<string, string> = {
      LIMIT_FILE_SIZE: "单文件大小超出限制",
      LIMIT_FILE_COUNT: "上传文件数量过多",
      LIMIT_UNEXPECTED_FILE: "请使用表单字段名 files 上传",
    };
    fail(res, 400, map[error.code] || error.message);
    return;
  }

  next(error);
};
