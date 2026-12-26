import { DataTypes, QueryTypes } from "sequelize";
import type { QueryInterface } from "sequelize";
import type { MigrationFn } from "umzug";

const avatar = (length: number) => ({ type: DataTypes.STRING(length), allowNull: true, comment: "头像 URL" });

export const up: MigrationFn<QueryInterface> = async ({ context }) => {
  await context.changeColumn("Users", "avatar", avatar(500));
};

export const down: MigrationFn<QueryInterface> = async ({ context }) => {
  const rows = await context.sequelize.query("SELECT 1 FROM Users WHERE CHAR_LENGTH(avatar) > 255 LIMIT 1", {
    type: QueryTypes.SELECT,
  });
  if (rows.length) throw new Error("存在超过 255 字符的头像，拒绝有损回滚");
  await context.changeColumn("Users", "avatar", avatar(255));
};
