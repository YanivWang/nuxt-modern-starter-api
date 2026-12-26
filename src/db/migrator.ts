/**
 * 文件职责：配置 Umzug 数据库迁移器。
 * 迁移上下文是 Sequelize QueryInterface，迁移执行记录存放在数据库中。
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SequelizeStorage, Umzug } from "umzug";

import { logger } from "../utils/logger.js";

import { baseline } from "./baseline.js";
import { database } from "./index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 沿用生产的 .js 标识，读取旧 .ts 记录时只做映射，避免改写已有迁移历史。
const migrationName = (name: string) => name.replace(/\.ts$/, ".js");

class MigrationStorage extends SequelizeStorage {
  override async executed() {
    const history = [...new Set((await super.executed()).map(migrationName))];
    const available = new Set(readdirSync(path.join(__dirname, "migrations")).map(migrationName));
    for (const id of baseline) {
      if (!available.has(id)) throw new Error("缺少必需迁移 " + id);
    }
    for (const id of history) {
      if (!available.has(id)) throw new Error("迁移历史不属于此项目或迁移文件缺失 " + id);
    }
    return history;
  }

  override async unlogMigration({ name }: { name: string }) {
    // 回滚也必须清除旧入口留下的记录，否则下一次 up 会漏跑。
    await this.syncModel();
    await this.model.destroy({ where: { name: [name, name.replace(/\.js$/, ".ts")] } });
  }
}

export const migrator = new Umzug({
  migrations: {
    glob: path.join(__dirname, "migrations/*.{js,ts}"),
    resolve: (params) => Umzug.defaultResolver({ ...params, name: migrationName(params.name) }),
  },
  context: database.sequelize.getQueryInterface(),
  storage: new MigrationStorage({ sequelize: database.sequelize }),
  logger: {
    info: (message) => logger.info("migration_info", { message }),
    warn: (message) => logger.warn("migration_warn", { message }),
    error: (message) => logger.error("migration_error", { message }),
    debug: (message) => logger.debug("migration_debug", { message }),
  },
});

export async function runPendingMigrations() {
  await migrator.up();
}
