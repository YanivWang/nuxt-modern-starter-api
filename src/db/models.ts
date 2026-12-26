/**
 * 文件职责：集中初始化 Sequelize 模型。
 * 统一在这里建立模型定义和关联，db/index.ts 只负责连接与导出模型实例。
 */
import { defineUserRefreshTokenModel } from "../modules/auth/user-refresh-token.model.js";
import { defineNewsArticleModel } from "../modules/content/news-article.model.js"; // @only news
import { defineDocumentModel } from "../modules/document/document.model.js"; // @only example
import { defineUserModel } from "../modules/user/user.model.js";
import { defineUserProfileModel } from "../modules/user/user-profile.model.js";
import { defineProjectModel } from "../modules/workspace/project.model.js"; // @only example
import { defineWorkspaceModel } from "../modules/workspace/workspace.model.js"; // @only example

import type { Sequelize } from "sequelize";

export function initModels(sequelize: Sequelize) {
  const User = defineUserModel(sequelize);
  // 关联在各模型定义函数内部完成；初始化顺序要先有 User，再挂依赖 User 的 profile/token 等模型。
  const UserProfile = defineUserProfileModel(sequelize, User);
  const UserRefreshToken = defineUserRefreshTokenModel(sequelize, User);
  const Workspace = defineWorkspaceModel(sequelize, User); // @only example
  const Project = defineProjectModel(sequelize, User, Workspace); // @only example
  const Document = defineDocumentModel(sequelize, User, Project); // @only example
  // 公开内容不挂在任何用户下，与 User 无关联，放在最后单独初始化。 // @only news
  const NewsArticle = defineNewsArticleModel(sequelize); // @only news

  return {
    User,
    UserProfile,
    UserRefreshToken,
    Workspace, // @only example
    Project, // @only example
    Document, // @only example
    NewsArticle, // @only news
  };
}
