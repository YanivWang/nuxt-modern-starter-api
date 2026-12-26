import { afterAll } from "vitest";

import { disposeTestStorage, storageRoot } from "../src/infrastructure/storage/local-file-storage.adapter.js";
import { projectRoot } from "../src/utils/projectRoot.js";

if (storageRoot === projectRoot) throw new Error("测试必须使用独立上传目录");
afterAll(disposeTestStorage);
