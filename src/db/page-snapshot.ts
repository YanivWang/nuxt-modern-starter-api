import { Transaction, type Sequelize } from "sequelize";

// Sequelize 的 findAndCountAll 会执行两条 SQL。让同一次翻页的总数和行共享读快照。
export function readPageSnapshot<T>(sequelize: Sequelize | undefined, read: (transaction: Transaction) => Promise<T>) {
  if (!sequelize) throw new Error("分页模型尚未注册");
  return sequelize.transaction({ readOnly: true, isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, read);
}
