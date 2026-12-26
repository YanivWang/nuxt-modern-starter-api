/** 文件职责：上传模块公开入口，只暴露路由工厂和存储 Ports。 */
export { createImageRoutes } from "./upload.routes.js"; // @only images
export { createChunkRoutes } from "./upload.routes.js"; // @only chunks
export { uploadError } from "./upload-error.js";
export type { FileStorage } from "./ports/file-storage.port.js";
export type { LargeUploadStorage } from "./ports/large-upload-storage.port.js"; // @only chunks
